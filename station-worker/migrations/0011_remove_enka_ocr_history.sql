-- 2026-12-06: ENKA kamera-OCR yedeği doğrulanmadan yayımlandığı için geçmişe hatalı
-- sıcaklık/nem/rüzgâr noktaları yazıldı (ör. 9,6° / %59 yerine gerçek 3,1° / %87).
-- Yalnızca OCR kaynaklı (observation_method = enka-camera-overlay) ENKA satırları silinir;
-- WeatherLink kaynaklı satırlara ve diğer istasyonlara dokunulmaz.
-- station_poll_history'de yöntem sütunu yok; OCR gözlem zamanları station_history
-- payload'ından bulunur, bu yüzden önce poll tablosu temizlenir.
DELETE FROM station_poll_history
WHERE station_key = 'enka'
  AND observed_at_utc IN (
    SELECT observed_at_utc FROM station_history
    WHERE station_key = 'enka'
      AND json_valid(payload_json)
      AND json_extract(payload_json, '$.observation_method') = 'enka-camera-overlay'
  );

DELETE FROM station_history
WHERE station_key = 'enka'
  AND json_valid(payload_json)
  AND json_extract(payload_json, '$.observation_method') = 'enka-camera-overlay';
