// "Günün yapısı" ekranı (/gunun-yapisi) için İstanbul yapıları.
// Sıra karışık tutuldu: art arda iki gün aynı dönemden ya da aynı semtten yapı gelmesin.
// wiki: İngilizce Vikipedi madde adı. Fotoğraf bu maddenin ana görselidir; dosya adı, çeken kişi ve
// lisans scripts/resolve_gunun_yapisi_photos.mjs ile Wikimedia Commons'tan alınıp gunun-yapisi-foto.json'a yazılır.
// Metin kuralları: yaygın kabul gören tarih verilir, araştırmacı adı geçmez, binanın bugünkü kullanımı anlatılmaz.
(function (root) {
  "use strict";
  root.ISTANBUL_YAPILAR = [
    {
      id: "ayasofya", ad: "Ayasofya", wiki: "Hagia Sophia",
      yil: "537", semt: "Sultanahmet",
      metin: "532'deki Nika İsyanı'nda yanan bazilikanın yerine I. Justinianus yaptırdı; mimarları Miletli İsidoros ile Trallesli Anthemios'tur. Beş yıl gibi kısa bir sürede bitti ve neredeyse bin yıl dünyanın en büyük kubbeli yapısı olarak kaldı. 1453'te camiye çevrildi, minareleri ve Mimar Sinan'ın payandaları Osmanlı döneminde eklendi."
    },
    {
      id: "rumeli-hisari", ad: "Rumeli Hisarı", wiki: "Rumelihisarı",
      yil: "1452", semt: "Sarıyer",
      metin: "II. Mehmed, kuşatmadan bir yıl önce Boğaz'ın en dar yerine yaklaşık dört ayda yaptırdı. Karşı kıyıdaki Anadolu Hisarı ile birlikte Karadeniz'den gelecek yardımı kesti. Üç büyük kulesini üç paşa, aradaki surları sultanın kendisi yaptırdı."
    },
    {
      id: "kariye", ad: "Kariye (Khora Manastırı)", wiki: "Chora Church",
      yil: "Mozaik ve freskler 1315–1321", semt: "Edirnekapı",
      metin: "Kökeni daha eskiye uzanan manastır kilisesi, bugünkü görünümünü 14. yüzyılın başında devlet adamı Theodoros Metokhites'in yaptırdığı onarıma borçludur. Mozaikleri ve yan şapeldeki Anastasis freski, geç Bizans sanatının en parlak örnekleri sayılır. 16. yüzyılın başında camiye çevrildi."
    },
    {
      id: "dolmabahce", ad: "Dolmabahçe Sarayı", wiki: "Dolmabahçe Palace",
      yil: "1843–1856", semt: "Beşiktaş",
      metin: "Sultan Abdülmecid, Topkapı'nın yerine Avrupa saraylarıyla yarışacak bir saray istedi; yapımı Garabet ve Nigoğayos Balyan yürüttü. Doldurulmuş bir koy üzerinde yükseldiği için adı Dolmabahçe'dir. Atatürk 10 Kasım 1938'de burada hayatını kaybetti."
    },
    {
      id: "yerebatan", ad: "Yerebatan Sarnıcı", wiki: "Basilica Cistern",
      yil: "6. yüzyıl", semt: "Sultanahmet",
      metin: "I. Justinianus döneminde, Stoa Bazilikası'nın altına Büyük Saray'a ve çevredeki yapılara su sağlamak için yapıldı. Tavanını 336 sütun taşır; sütunların çoğu eski yapılardan getirilmiş parçalardır. Bir sütunun altındaki iki Medusa başı da başka bir yapıdan taşınmıştır."
    },
    {
      id: "suleymaniye", ad: "Süleymaniye Camii", wiki: "Süleymaniye Mosque",
      yil: "1550–1557", semt: "Süleymaniye",
      metin: "Kanuni Sultan Süleyman için Mimar Sinan'ın yaptığı külliye; medreseleri, darüşşifası, imareti ve hamamıyla bir mahalle büyüklüğündedir. Sinan bu eseri kendi deyişiyle kalfalık dönemine sayar. Kanuni ile Hürrem Sultan'ın türbeleri caminin kıble tarafında, Sinan'ın türbesi külliyenin köşesindedir."
    },
    {
      id: "haydarpasa", ad: "Haydarpaşa Garı", wiki: "Haydarpaşa railway station",
      yil: "1906–1908", semt: "Kadıköy",
      metin: "Anadolu ve Bağdat demiryolunun İstanbul'daki başlangıç istasyonu olarak Alman mimarlar Otto Ritter ve Helmut Cuno'nun tasarımıyla yapıldı. Deniz kıyısındaki zemine binlerce ahşap kazık çakılarak oturtuldu. 1917'deki cephane patlaması ve 2010'daki çatı yangını gibi büyük hasarlar gördü."
    },
    {
      id: "kucuk-ayasofya", ad: "Küçük Ayasofya", wiki: "Little Hagia Sophia",
      yil: "527–536", semt: "Kumkapı",
      metin: "Azizler Sergios ve Bakkhos adına I. Justinianus ile Theodora'nın yaptırdığı kilise, Ayasofya'dan birkaç yıl önce bitti. Sekizgen planlı kubbeli yapısı yüzünden Ayasofya'nın denemesi diye anılır, ancak bu bir söylencedir. II. Bayezid döneminde, 16. yüzyılın başında camiye çevrildi."
    },
    {
      id: "galata-kulesi", ad: "Galata Kulesi", wiki: "Galata Tower",
      yil: "1348", semt: "Galata",
      metin: "Cenevizliler, Galata kolonisini çeviren surların en yüksek noktasına İsa Kulesi adıyla yaptı. Osmanlı döneminde gözetleme ve yangın kulesi olarak kullanıldı, yangınlardan sonra birkaç kez onarıldı. Hezarfen Ahmed Çelebi'nin buradan Üsküdar'a uçtuğu anlatısı Evliya Çelebi'den gelir."
    },
    {
      id: "fatih-camii", ad: "Fatih Camii", wiki: "Fatih Mosque",
      yil: "1463–1470, yeniden 1771", semt: "Fatih",
      metin: "II. Mehmed, Havariyun Kilisesi'nin bulunduğu tepeye şehrin ilk büyük selatin külliyesini yaptırdı. İlk cami 1766 depreminde yıkıldı ve III. Mustafa döneminde farklı bir planla yeniden yapıldı. Fatih Sultan Mehmed'in türbesi caminin kıble duvarının arkasındadır."
    },
    {
      id: "valens", ad: "Bozdoğan (Valens) Su Kemeri", wiki: "Aqueduct of Valens",
      yil: "368'de tamamlandı", semt: "Saraçhane",
      metin: "Trakya'dan gelen suyu şehrin tepeleri arasındaki vadiden geçirmek için İmparator Valens döneminde tamamlandı. Bizans ve Osmanlı boyunca defalarca onarıldı; Mimar Sinan da Kırkçeşme suları için kemeri elden geçirdi. Atatürk Bulvarı bugün kemerin altından geçer."
    },
    {
      id: "sultanahmet", ad: "Sultanahmet Camii", wiki: "Sultan Ahmed Mosque",
      yil: "1609–1617", semt: "Sultanahmet",
      metin: "I. Ahmed, Hipodrom'un kenarına Mimar Sinan'ın öğrencisi Sedefkâr Mehmed Ağa'ya yaptırdı. Altı minaresiyle dikkat çeker; iç mekânı süsleyen yirmi binden fazla İznik çinisi yüzünden Avrupa'da Mavi Cami diye anılır. Sultan, caminin bitişinden kısa süre sonra öldü ve külliyedeki türbesine gömüldü."
    },
    {
      id: "kiz-kulesi", ad: "Kız Kulesi", wiki: "Maiden's Tower",
      yil: "Bizans döneminden, bugünkü hali 18.–19. yüzyıl", semt: "Üsküdar açıkları",
      metin: "Kayalık üzerindeki ilk yapı Bizans dönemine uzanır; Boğaz'ın girişini gözetmek için kullanıldı. Osmanlı döneminde fener ve gözetleme yeri oldu, 1721'deki yangından sonra yeniden yapıldı ve 1832'de II. Mahmud döneminde onarıldı. Adı, yılan sokacağı kehanetinden korumak için kuleye kapatılan prenses söylencesinden gelir."
    },
    {
      id: "rustem-pasa", ad: "Rüstem Paşa Camii", wiki: "Rüstem Pasha Mosque",
      yil: "1561–1563", semt: "Eminönü",
      metin: "Kanuni'nin sadrazamı ve damadı Rüstem Paşa için Mimar Sinan yaptı; paşa yapım başlamadan öldü, caminin yapımını eşi Mihrimah Sultan sürdürdü. Çarşının içinde, altı dükkânlarla dolu yüksek bir platform üzerinde durur. İç ve dış duvarlarını kaplayan çiniler İznik çiniciliğinin en parlak dönemindendir."
    },
    {
      id: "theodosius-surlari", ad: "Theodosius Surları", wiki: "Walls of Constantinople",
      yil: "413, dış sur 447", semt: "Yedikule'den Haliç'e",
      metin: "II. Theodosius döneminde yapılan iç sura, 447 depreminden sonra dış sur ve hendek eklendi; böylece kara tarafı üç katlı bir savunma hattına dönüştü. Yaklaşık bin yıl boyunca birçok kuşatmayı geri çevirdi. 29 Mayıs 1453'te Topkapı ile Edirnekapı arasındaki kesimde aşıldı."
    },
    {
      id: "ortakoy", ad: "Ortaköy Camii", wiki: "Ortaköy Mosque",
      yil: "1854–1856", semt: "Ortaköy",
      metin: "Sultan Abdülmecid için Nigoğayos Balyan yaptı; asıl adı Büyük Mecidiye Camii'dir. Deniz kıyısında, neobarok süslemeli cephesi ve geniş pencereleriyle bildiğimiz klasik camilerden çok farklıdır. Boğaz Köprüsü'nün yanındaki konumu onu İstanbul'un en çok fotoğraflanan yapılarından biri yaptı."
    },
    {
      id: "aya-irini", ad: "Aya İrini", wiki: "Hagia Irene",
      yil: "6. yüzyıl, 740 sonrası onarım", semt: "Topkapı Sarayı Birinci Avlu",
      metin: "İlk kilise 4. yüzyıla uzanır; 532'de Nika İsyanı'nda yanınca I. Justinianus yeniden yaptırdı. 740 depreminden sonra onarıldı; apsisteki büyük haç, ikonoklazma döneminden kalmadır. Osmanlı döneminde camiye çevrilmedi, silah deposu olarak kullanıldı."
    },
    {
      id: "kapalicarsi", ad: "Kapalıçarşı", wiki: "Grand Bazaar, Istanbul",
      yil: "1460'lar", semt: "Beyazıt",
      metin: "Çekirdeğini II. Mehmed'in fetihten kısa süre sonra yaptırdığı Cevahir Bedesteni oluşturur; Ayasofya'ya gelir sağlamak için kurulan vakfın parçasıydı. Zamanla çevresine hanlar ve sokaklar eklenerek kapalı bir çarşı kentine dönüştü. Pek çok yangın ve 1894 depremi sonrasında onarıldı."
    },
    {
      id: "beylerbeyi", ad: "Beylerbeyi Sarayı", wiki: "Beylerbeyi Palace",
      yil: "1861–1865", semt: "Beylerbeyi",
      metin: "Sultan Abdülaziz için Sarkis Balyan'ın yaptığı yazlık saraydır; yabancı hükümdarlar burada ağırlandı. 1869'da Fransa İmparatoriçesi Eugénie de konuklar arasındaydı. II. Abdülhamid, tahttan indirildikten sonraki son yıllarını bu sarayda geçirdi ve 1918'de burada öldü."
    },
    {
      id: "sehzade", ad: "Şehzade Camii", wiki: "Şehzade Mosque",
      yil: "1543–1548", semt: "Şehzadebaşı",
      metin: "Kanuni Sultan Süleyman, genç yaşta ölen oğlu Şehzade Mehmed'in anısına yaptırdı. Mimar Sinan'ın ilk büyük selatin camisidir; Sinan bu eseri çıraklık, Süleymaniye'yi kalfalık, Edirne'deki Selimiye'yi ustalık eseri sayar. Merkezi kubbe dört yarım kubbeyle desteklenir."
    },
    {
      id: "dikilitas", ad: "Dikilitaş (Theodosius Obeliski)", wiki: "Obelisk of Theodosius",
      yil: "MÖ 15. yüzyıl, İstanbul'da 390", semt: "Sultanahmet Meydanı",
      metin: "Mısır'da Karnak'taki tapınak için III. Thutmose döneminde yontuldu. I. Theodosius 390'da Hipodrom'un ortasına diktirdi; dikilişini anlatan sahneler mermer kaidenin yüzlerinde görülür. Taşın yalnızca üst kısmının getirildiği düşünülür."
    },
    {
      id: "galata-mevlevihanesi", ad: "Galata Mevlevihanesi", wiki: "Galata Mevlevi House Museum", trwiki: "Galata Mevlevihanesi", ara: "Galata Mevlevihanesi semahane",
      yil: "1491", semt: "Tünel",
      metin: "İstanbul'un ilk mevlevihanesi, II. Bayezid döneminde kuruldu. Ahşap semahane 18. yüzyılın sonunda III. Selim döneminde yenilendi. Divan şiirinin son büyük ustası Şeyh Galib, burada şeyhlik yaptı ve bahçedeki hazirede yatar."
    },
    {
      id: "yeni-cami", ad: "Yeni Cami", wiki: "New Mosque (Istanbul)",
      yil: "1597–1665", semt: "Eminönü",
      metin: "Safiye Sultan 1597'de yaptırmaya başladı, mimar Davud Ağa'ydı; sultanın ölümüyle inşaat uzun yıllar yarım kaldı. 1660 yangınından sonra Turhan Hatice Sultan yapıyı tamamlattı. Külliyenin gelir kaynağı olarak yanına Mısır Çarşısı yapıldı."
    },
    {
      id: "yedikule", ad: "Yedikule Hisarı", wiki: "Yedikule Fortress",
      yil: "1458", semt: "Yedikule",
      metin: "II. Mehmed, kara surlarının güney ucundaki Altın Kapı'yı içine alan bir iç kale yaptırdı. Altın Kapı, Bizans imparatorlarının zafer törenlerinde şehre girdiği anıtsal kapıydı. Hisar, Osmanlı döneminde hazine ve zindan olarak kullanıldı; II. Osman 1622'de burada öldürüldü."
    },
    {
      id: "nuruosmaniye", ad: "Nuruosmaniye Camii", wiki: "Nuruosmaniye Mosque",
      yil: "1748–1755", semt: "Çemberlitaş",
      metin: "I. Mahmud başlattı, III. Osman tamamlattı ve adını da ona borçludur. İstanbul'daki ilk büyük barok camidir; avlusu yarım daire biçiminde, süslemeleri Avrupa etkilidir. Kapalıçarşı'nın kapılarından birinin hemen yanında yükselir."
    },
    {
      id: "pantokrator", ad: "Zeyrek Camii (Pantokrator Manastırı)", wiki: "Zeyrek Mosque",
      yil: "1118–1136", semt: "Zeyrek",
      metin: "II. Ioannes Komnenos ile eşi Eirene'nin kurduğu manastırın yan yana bitişik üç kilisesidir; aradaki şapel hanedanın mezar yeri oldu. Manastırın içinde Bizans'ın önemli hastanelerinden biri vardı. Fetihten sonra burada medrese açan Molla Zeyrek'in adıyla anılır."
    },
    {
      id: "hurrem-hamami", ad: "Haseki Hürrem Sultan Hamamı", wiki: "Hagia Sophia Hurrem Sultan Bathhouse",
      yil: "1556–1557", semt: "Sultanahmet",
      metin: "Hürrem Sultan için Mimar Sinan, Ayasofya ile Sultanahmet arasında, eski Zeuksippos Hamamı'nın bulunduğu bölgeye yaptı. Kadınlar ve erkekler bölümü aynı eksen üzerinde art arda dizilmiş bir çifte hamamdır. Sinan'ın en görkemli hamamlarından sayılır."
    },
    {
      id: "sirkeci", ad: "Sirkeci Garı", wiki: "Sirkeci railway station",
      yil: "1888–1890", semt: "Sirkeci",
      metin: "Avrupa'ya giden demiryolunun İstanbul ucu olarak Alman mimar August Jasmund'un tasarımıyla yapıldı. Doğu ve Batı mimarisini bir araya getiren cephesi ve renkli camlı büyük pencereleriyle tanınır. Paris'ten gelen Şark Ekspresi'nin son durağıydı."
    },
    {
      id: "mihrimah-edirnekapi", ad: "Mihrimah Sultan Camii (Edirnekapı)", wiki: "Mihrimah Sultan Mosque (Edirnekapı)",
      yil: "1560'lar", semt: "Edirnekapı",
      metin: "Kanuni'nin kızı Mihrimah Sultan için Mimar Sinan yaptı; şehrin en yüksek tepelerinden birinde, surların hemen içindedir. Kubbeyi taşıyan duvarlar onlarca pencereyle açıldığı için iç mekân çok aydınlıktır. 1766 ve 1894 depremlerinde hasar gördü, sonra onarıldı."
    },
    {
      id: "yilanli-sutun", ad: "Yılanlı Sütun", wiki: "Serpentine Column",
      yil: "MÖ 479, İstanbul'da 4. yüzyıl", semt: "Sultanahmet Meydanı",
      metin: "Yunan şehirleri, Plataia'da Perslere karşı kazandıkları zaferin anısına Delfi'deki Apollon Tapınağı'na adadı. I. Konstantin, yeni başkentini süslemek için Hipodrom'a getirtti. Üç yılanın başları sonradan kırıldı; yalnızca bir başın bir parçası korunabildi."
    },
    {
      id: "eyup-sultan", ad: "Eyüp Sultan Camii", wiki: "Eyüp Sultan Mosque",
      yil: "1458, yeniden 1800", semt: "Eyüp",
      metin: "II. Mehmed, 7. yüzyıldaki Arap kuşatması sırasında ölen Ebu Eyyub el-Ensari'nin mezarının yanına fetihten sonraki ilk camiyi yaptırdı. Osmanlı sultanları tahta çıkınca burada kılıç kuşanırdı. İlk cami depremde ağır hasar gördü ve III. Selim döneminde 1800'de yeniden yapıldı."
    },
    {
      id: "topkapi", ad: "Topkapı Sarayı", wiki: "Topkapı Palace",
      yil: "1460'lar–1478", semt: "Sarayburnu",
      metin: "II. Mehmed, eski Akropol tepesine yeni sarayını yaptırdı; dört avlu çevresinde, yüzyıllar içinde eklenen köşk ve dairelerle büyüdü. Yaklaşık dört yüz yıl devletin yönetim merkezi ve sultanların evi oldu. 1856'da saray Dolmabahçe'ye taşındı."
    },
    {
      id: "bulgar-kilisesi", ad: "Sveti Stefan Bulgar Kilisesi", wiki: "Bulgarian St. Stephen Church",
      yil: "1898", semt: "Balat",
      metin: "Haliç kıyısındaki kilise, Viyana'da parçalar hâlinde dökme demirden üretildi ve gemilerle getirilip burada birleştirildi. Önceki ahşap kilisenin yerine yapıldı. Prefabrik demir kiliselerin dünyada ayakta kalan ender örneklerindendir."
    },
    {
      id: "sokollu-kadirga", ad: "Sokollu Mehmed Paşa Camii (Kadırga)", wiki: "Sokollu Mehmed Pasha Mosque", trwiki: "Sokullu Mehmed Paşa Camii", ara: "Sokollu Mehmet Pasha Mosque Kadirga exterior",
      yil: "1571–1572", semt: "Kadırga",
      metin: "Sadrazam Sokollu Mehmed Paşa ve eşi II. Selim'in kızı Esmahan Sultan için Mimar Sinan yaptı. Eğimli bir arazide, medresesiyle birlikte avluyu çevreleyen ustaca bir yerleşime sahiptir. Mihrap ve minberin çevresinde Kâbe'den getirildiği söylenen taş parçaları vardır."
    },
    {
      id: "cemberlitas", ad: "Çemberlitaş (Konstantin Sütunu)", wiki: "Column of Constantine",
      yil: "330", semt: "Çemberlitaş",
      metin: "I. Konstantin, şehri yeni başkent ilan ettiği yıl kendi forumunun ortasına diktirdi; tepesinde imparatorun heykeli vardı. Gövdesi Mısır'dan getirilen porfir taş bloklarından oluşur. Yangın ve depremlerden sonra demir çemberlerle güçlendirildi; adı da buradan gelir."
    },
    {
      id: "yildiz", ad: "Yıldız Sarayı", wiki: "Yıldız Palace",
      yil: "19. yüzyıl", semt: "Beşiktaş",
      metin: "Geniş bir korunun içine yayılan köşk ve kasırlardan oluşur. II. Abdülhamid, 1877'den 1909'a kadar devleti buradan yönetti; saray döneminde marangoz atölyesi, tiyatro ve porselen fabrikası kuruldu. Tek bir bina değil, yamaca yayılmış bir yapılar topluluğudur."
    },
    {
      id: "pammakaristos", ad: "Fethiye Camii (Pammakaristos)", wiki: "Pammakaristos Church",
      yil: "12. yüzyıl, şapel 14. yüzyıl başı", semt: "Çarşamba",
      metin: "Bizans manastır kilisesine 14. yüzyılın başında mozaiklerle süslü bir yan şapel eklendi. Fetihten sonra uzun yıllar Rum Ortodoks Patrikhanesi olarak kullanıldı. 1591'de III. Murad döneminde camiye çevrildi ve fetihleri anmak için Fethiye adını aldı."
    },
    {
      id: "ahmet3-cesmesi", ad: "III. Ahmed Çeşmesi", wiki: "Fountain of Ahmed III",
      yil: "1728", semt: "Sultanahmet",
      metin: "Lale Devri'nde Topkapı Sarayı'nın Bab-ı Hümayun kapısının önüne yaptırıldı. Dört cephesinde çeşme, köşelerinde gelip geçene su dağıtılan sebiller vardır. Cephelerdeki şiirlerden biri Sultan III. Ahmed'in kendisine aittir."
    },
    {
      id: "kilic-ali-pasa", ad: "Kılıç Ali Paşa Camii", wiki: "Kılıç Ali Pasha Complex",
      yil: "1580–1581", semt: "Tophane",
      metin: "İnebahtı yenilgisinden sonra donanmayı yeniden kuran kaptan-ı derya Kılıç Ali Paşa için Mimar Sinan yaptı. Planı Ayasofya'nın küçültülmüş bir yorumu gibidir. Külliyede bir medrese, bir hamam ve paşanın türbesi de vardır."
    },
    {
      id: "binbirdirek", ad: "Binbirdirek Sarnıcı", wiki: "Cistern of Philoxenos",
      yil: "4.–6. yüzyıl", semt: "Sultanahmet",
      metin: "Konstantin döneminde yapıldığı, 6. yüzyılda yenilendiği kabul edilen kapalı sarnıç, şehrin en büyüklerinden biridir. Tavanını 224 sütun taşır ve her sütun üst üste konmuş iki parçadan oluşur. Binbirdirek adını sütunlarının çokluğundan alır."
    },
    {
      id: "arkeoloji-muzesi", ad: "İstanbul Arkeoloji Müzesi binası", wiki: "Istanbul Archaeology Museums",
      yil: "1891", semt: "Gülhane",
      metin: "Osman Hamdi Bey'in girişimiyle, mimar Alexandre Vallaury'nin tasarımıyla yapıldı. Neoklasik cephesi, Sayda kazısında bulunan İskender Lahdi'nden esinlenmiştir. Türkiye'de müze olarak tasarlanıp yapılan ilk binadır."
    },
    {
      id: "mihrimah-uskudar", ad: "Mihrimah Sultan Camii (Üsküdar)", wiki: "Mihrimah Sultan Mosque (Üsküdar)",
      yil: "1546–1548", semt: "Üsküdar İskelesi",
      metin: "Mimar Sinan'ın Mihrimah Sultan için yaptığı ilk camidir; halk arasında İskele Camii diye bilinir. Önündeki geniş son cemaat yeri yapıya kendine özgü bir görünüm verir. Külliyede caminin yanında bir medrese ve bir sıbyan mektebi de vardır."
    },
    {
      id: "cumhuriyet-aniti", ad: "Taksim Cumhuriyet Anıtı", wiki: "Republic Monument",
      yil: "1928", semt: "Taksim",
      metin: "İtalyan heykeltıraş Pietro Canonica yaptı ve 8 Ağustos 1928'de açıldı. Bir yüzünde Kurtuluş Savaşı, öbür yüzünde Cumhuriyet temsil edilir; Atatürk'ün yanında İsmet İnönü ve Fevzi Çakmak da yer alır. Meydanın adı, 18. yüzyılda kurulan su dağıtım yapısı taksimden gelir."
    }
  ];
})(typeof window !== "undefined" ? window : globalThis);
