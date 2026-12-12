package com.muhsin.icsensor

/**
 * Uydu testinin Android'den bağımsız, birim testli kısmı: ham GNSS ölçümlerini banda ve uydu sistemine
 * göre sayar, sonunda telefonun su buharı / iyonosfer ölçümüne uygun olup olmadığını Türkçe söyler.
 *
 * Neden bu sayılar: troposferdeki su buharı (ZTD) için L1 taşıyıcı fazı (ADR) kesintisiz ve geçerli olmalı;
 * iyonosfer (TEC) için aynı uydudan iki ayrı frekans (L1 + L5/E5a) gerekir.
 */
object GnssProbeMath {
    // android.location.GnssStatus sabitleriyle aynı değerler (birim testte Android sınıfı yok).
    const val GPS = 1
    const val SBAS = 2
    const val GLONASS = 3
    const val QZSS = 4
    const val BEIDOU = 5
    const val GALILEO = 6
    const val IRNSS = 7

    // android.location.GnssMeasurement sabitleriyle aynı değerler.
    const val ADR_VALID = 1
    const val ADR_RESET = 2
    const val ADR_CYCLE_SLIP = 4
    const val STATE_TOW_DECODED = 8
    const val STATE_TOW_KNOWN = 16384
    const val STATE_GLO_TOD_DECODED = 128
    const val STATE_GLO_TOD_KNOWN = 32768

    /** Ölçüm durumu (GnssMeasurementsEvent.Callback): 0 desteklenmiyor, 1 hazır, 2 konum kapalı. */
    const val STATUS_NOT_SUPPORTED = 0
    const val STATUS_READY = 1
    const val STATUS_LOCATION_DISABLED = 2
    const val STATUS_UNKNOWN = -1

    /** Bu kadar süre ölçüm gelmezse izleme kesildi sayılır (telefon pil için aralıklı izliyor olabilir). */
    const val GAP_MS = 2500L

    fun constellationName(type: Int): String = when (type) {
        GPS -> "GPS"
        SBAS -> "SBAS"
        GLONASS -> "GLONASS"
        QZSS -> "QZSS"
        BEIDOU -> "BeiDou"
        GALILEO -> "Galileo"
        IRNSS -> "NavIC"
        else -> "Diğer"
    }

    /**
     * Taşıyıcı frekansı → bant. Android belgesi: frekans verilmemişse L1 kabul edilir.
     * L1: GPS L1, Galileo E1, BeiDou B1I/B1C, QZSS L1, GLONASS G1. L5: GPS L5, Galileo E5a/E5b, BeiDou B2a/B2b.
     */
    fun band(frequencyHz: Double?): String {
        if (frequencyHz == null || !frequencyHz.isFinite() || frequencyHz <= 0.0) return "L1"
        val mhz = frequencyHz / 1e6
        return when {
            mhz in 1559.0..1610.0 -> "L1"
            mhz in 1164.0..1215.0 -> "L5"
            mhz in 1215.0..1260.0 -> "L2"
            mhz in 1260.0..1300.0 -> "B3"
            else -> "Diğer"
        }
    }

    fun pseudorangeUsable(state: Int, constellation: Int): Boolean =
        if (constellation == GLONASS) state and (STATE_GLO_TOD_DECODED or STATE_GLO_TOD_KNOWN) != 0
        else state and (STATE_TOW_DECODED or STATE_TOW_KNOWN) != 0

    fun median(values: List<Double>): Double? {
        if (values.isEmpty()) return null
        val s = values.sorted()
        val m = s.size / 2
        return if (s.size % 2 == 1) s[m] else (s[m - 1] + s[m]) / 2.0
    }

    /** İç sensör adresinden test adresini türetir: …/api/indoor/ingest → …/api/gnss/probe */
    fun probeUrl(indoorUrl: String): String {
        val base = indoorUrl.trim()
        val at = base.indexOf("/api/")
        return if (at >= 0) base.substring(0, at) + "/api/gnss/probe" else base.trimEnd('/') + "/api/gnss/probe"
    }

    fun pct(part: Int, whole: Int): Int = if (whole <= 0) 0 else Math.round(part * 100.0 / whole).toInt()

    fun clock(seconds: Long): String = "%d:%02d".format(seconds / 60, seconds % 60)

    class BandStats {
        var measurements = 0
        var adrValid = 0
        var cycleSlips = 0
        var resets = 0
        var pseudorangeOk = 0
        val sats = HashSet<String>()
        val adrSats = HashSet<String>()
        val cn0 = ArrayList<Double>()
    }

    /** Test boyunca gelen ölçümleri sayar. Android'e bağlı değildir. */
    class Tally {
        val bands = LinkedHashMap<String, BandStats>()
        /** uydu sistemi → bant → uydu kimlikleri */
        val constellations = LinkedHashMap<String, LinkedHashMap<String, HashSet<Int>>>()
        var epochs = 0
        var emptyEpochs = 0
        var gaps = 0
        var longestGapMs = 0L
        var discontinuities = 0
        private var lastEpochMs = -1L
        private var lastDiscontinuity = Int.MIN_VALUE
        var navMessages = 0
        var locationFixes = 0
        var statusSeenMax = 0
        var statusUsedMax = 0
        var statusL5SeenMax = 0
        var measurementStatus = STATUS_UNKNOWN

        fun epoch(nowMs: Long, measurementCount: Int, discontinuityCount: Int) {
            epochs++
            if (measurementCount == 0) emptyEpochs++
            if (lastEpochMs >= 0) {
                val gap = nowMs - lastEpochMs
                if (gap > GAP_MS) gaps++
                if (gap > longestGapMs) longestGapMs = gap
            }
            lastEpochMs = nowMs
            if (lastDiscontinuity != Int.MIN_VALUE && discontinuityCount != lastDiscontinuity) discontinuities++
            lastDiscontinuity = discontinuityCount
        }

        fun measurement(constellation: Int, svid: Int, frequencyHz: Double?, adrState: Int, state: Int, cn0DbHz: Double) {
            val band = band(frequencyHz)
            val name = constellationName(constellation)
            val key = "$name-$svid"
            val stats = bands.getOrPut(band) { BandStats() }
            stats.measurements++
            stats.sats += key
            if (cn0DbHz.isFinite() && cn0DbHz > 0) stats.cn0 += cn0DbHz
            if (adrState and ADR_VALID != 0) { stats.adrValid++; stats.adrSats += key }
            if (adrState and ADR_CYCLE_SLIP != 0) stats.cycleSlips++
            if (adrState and ADR_RESET != 0) stats.resets++
            if (pseudorangeUsable(state, constellation)) stats.pseudorangeOk++
            constellations.getOrPut(name) { LinkedHashMap() }.getOrPut(band) { HashSet() } += svid
        }

        fun status(seen: Int, used: Int, l5Seen: Int) {
            statusSeenMax = maxOf(statusSeenMax, seen)
            statusUsedMax = maxOf(statusUsedMax, used)
            statusL5SeenMax = maxOf(statusL5SeenMax, l5Seen)
        }

        fun totalMeasurements(): Int = bands.values.sumOf { it.measurements }
        fun l1(): BandStats = bands["L1"] ?: BandStats()
        fun second(): BandStats = bands["L5"] ?: BandStats()
    }

    /** Kısa karar: her alan "yes" / "no" / "unknown". */
    data class Verdict(
        val raw: String,
        val carrierPhaseL1: String,
        val dualFrequency: String,
        val carrierPhaseL5: String,
        val continuous: String,
        val ionosphere: String,
        val waterVapor: String,
        val lines: List<String>
    )

    /** Ölçümler bu oranın üstünde geçerli fazla gelirse taşıyıcı faz "var" sayılır. */
    const val ADR_MIN_SHARE = 20

    /**
     * Su buharı hesabı (statik PPP) için faz en az yarım saat kopmadan izlenmeli. Fazlı uydu başına
     * dakikada bundan sık kopma (≈ 5 dakikada bir) olursa bu konumda hesap yapılamaz.
     */
    const val MAX_SLIPS_PER_SAT_MINUTE = 0.2

    /** Bundan az uydu görülürse ölçüm için gökyüzü yetersizdir (konum için en az 4 uydu gerekir). */
    const val MIN_SATELLITES = 4

    /** Ortanca sinyal gücü bunun altındaysa sinyal zayıf sayılır (açık gökyüzünde telefonlar ~35–45 dB-Hz). */
    const val WEAK_CN0_DBHZ = 30.0

    fun slipsPerSatMinute(stats: BandStats, durationSeconds: Long): Double {
        val sats = stats.adrSats.size
        if (sats == 0 || durationSeconds <= 0) return 0.0
        return stats.cycleSlips / (sats * durationSeconds / 60.0)
    }

    fun oneDecimal(value: Double): String = "%.1f".format(java.util.Locale.ROOT, value).replace('.', ',')

    fun verdict(t: Tally, durationSeconds: Long): Verdict {
        val lines = ArrayList<String>()
        val total = t.totalMeasurements()
        if (total == 0) {
            val why = when (t.measurementStatus) {
                STATUS_NOT_SUPPORTED -> "Telefon ham uydu ölçümü vermiyor (Android 'desteklenmiyor' dedi)."
                STATUS_LOCATION_DISABLED -> "Konum kapalı olduğu için ölçüm gelmedi. Konumu açıp testi yeniden başlatın."
                else -> if (t.statusSeenMax == 0) "Hiç uydu görülmedi. Telefonu balkona ya da açık pencerenin önüne koyup yeniden deneyin."
                else if (t.statusSeenMax < MIN_SATELLITES) "Yalnızca ${t.statusSeenMax} uydu görüldü; ölçüm için yetmez. Telefonu balkona ya da açık pencerenin önüne koyup yeniden deneyin."
                else "Uydular görüldü ama ham ölçüm gelmedi; telefon büyük ihtimalle ham ölçüm vermiyor."
            }
            lines += why
            val enoughSky = t.statusSeenMax >= MIN_SATELLITES
            val raw = if (t.measurementStatus == STATUS_NOT_SUPPORTED || (enoughSky && t.measurementStatus != STATUS_LOCATION_DISABLED)) "no" else "unknown"
            return Verdict(raw, "unknown", "unknown", "unknown", "unknown", "unknown", "unknown", lines)
        }
        val l1 = t.l1()
        val l5 = t.second()
        val l1Share = pct(l1.adrValid, l1.measurements)
        val l5Share = pct(l5.adrValid, l5.measurements)
        val phaseL1 = if (l1.measurements > 0 && l1Share >= ADR_MIN_SHARE) "yes" else "no"
        val dual = if (l5.sats.isNotEmpty()) "yes" else "no"
        val phaseL5 = if (dual == "no") "no" else if (l5Share >= ADR_MIN_SHARE) "yes" else "no"
        // Saniyede bir tur beklenir; boşluk yoksa ve turlar sürenin büyük kısmını kaplıyorsa izleme kesintisiz.
        val continuous = if (t.gaps == 0 && t.epochs >= durationSeconds * 0.8) "yes" else "no"

        lines += "Ham ölçüm: var (${t.epochs} tur, ${l1.sats.size + l5.sats.size} uydu-bant)."
        lines += if (phaseL1 == "yes") "L1 taşıyıcı faz: var, ölçümlerin %$l1Share'inde geçerli (${l1.adrSats.size} uydu, ${l1.cycleSlips} faz kopması)."
        else if (l1.adrValid > 0) "L1 taşıyıcı faz: çok az (%$l1Share geçerli), kullanılamaz."
        else "L1 taşıyıcı faz: yok."
        lines += if (dual == "yes") "İkinci frekans (L5/E5a): var, ${l5.sats.size} uydu." else "İkinci frekans (L5/E5a): yok, telefon yalnızca L1 alıyor."
        if (dual == "yes") lines += if (phaseL5 == "yes") "L5 taşıyıcı faz: var (%$l5Share geçerli)." else "L5 taşıyıcı faz: yok."
        lines += if (continuous == "yes") "İzleme: kesintisiz." else "İzleme: aralıklı (${t.gaps} kesinti, en uzunu ${t.longestGapMs / 1000} sn)."

        val slipRate = slipsPerSatMinute(l1, durationSeconds)
        val steadyPhase = slipRate <= MAX_SLIPS_PER_SAT_MINUTE
        val cn0 = median(l1.cn0)
        if (cn0 != null) lines += "Sinyal gücü (ortanca): ${Math.round(cn0)} dB-Hz" + if (cn0 < WEAK_CN0_DBHZ) ", zayıf." else "."
        val iono = if (dual == "yes" && l5.pseudorangeOk > 0) "yes" else "no"
        val vapor = if (phaseL1 == "yes" && continuous == "yes" && steadyPhase) "yes" else "no"
        lines += if (iono == "yes") "İyonosfer (TEC): çift frekans var, kabaca ölçülebilir."
        else "İyonosfer (TEC): ölçülemez, çünkü ikinci frekans yok."
        lines += if (vapor == "yes") "Su buharı: telefonun verisi uygun görünüyor; hesap için yakındaki bir istasyonun düzeltmesi gerekir."
        else if (phaseL1 == "yes" && !steadyPhase) "Su buharı: bu konumda hesaplanamaz; faz çok sık kopuyor (uydu başına dakikada ${oneDecimal(slipRate)} kez). Hesap için fazın en az yarım saat kopmaması gerekir."
        else if (phaseL1 == "yes") "Su buharı: faz var ama izleme kesintili; geliştirici seçeneklerinde \"GNSS ölçümlerini zorla\" açıkken yeniden denenmeli."
        else "Su buharı: hesaplanamaz, çünkü taşıyıcı faz yok."
        return Verdict("yes", phaseL1, dual, phaseL5, continuous, iono, vapor, lines)
    }
}
