# Yöntem

Ex Situ’nun köken bilgilerini nasıl okuduğu ve haritada nasıl gösterdiği. Betikler [açık depoda](https://github.com/exsitu-org/exsitu).

## 1. Kayıtların okunması

- Açık verileri, kataloglardan aktarılan dosyaları ve kamuya açık koleksiyon sayfalarını inceleriz. Bazı kayıtlar Europeana ya da museum-digital üzerinden gelir. [Koleksiyonlar](/collections) sayfası her erişim yolunu belirtir.
- “Ex situ”, eseri elinde bulunduran kurumun belgelenen kökenden farklı bir yerde olması demektir. Eserin oraya nasıl geldiğine dair bir şey söylemez.
- “Köken”, kurumun kaydettiği yerdir: eserin bulunduğu, yapıldığı ya da kullanıldığı yer. Her kaynaktan tek bir alan okuruz ve onu yeniden yorumlamayız.
- Her kayıtta envanter numarası, kaynak bağlantısı ve yer adının kaynaktaki yazımı korunur.

{{origins}}

## 2. Yerleri haritada bulmak

- Yer adları bilinen yazım biçimleri ve GeoNames yer adları diziniyle eşleştirilir. Tahmin yürütmeyiz: belirsiz yerler işaretlenir.
- Yerler bugünkü adlarıyla gösterilir. Varsa eski adları parantez içinde yer alır: Al-Shirqat (Assur). Sömürge yönetimlerinin verdiği adlar gösterilmez.
- Birkaç ülkeye yayılan tarihsel bir birim her birinin altında görünür. Polinezya gibi bir bölge başlı başına bir noktadır. Bölgeler coğrafyalarına göre adlandırılır: “Yakın Doğu”, Güneybatı Asya ve Kuzey Afrika olarak gösterilir.
- “?”, kurumun atfının kesin olmadığını gösterir. Birden çok olası kökeni olan bir kayıt bu yerlerin her birinde görünür ve toplamda bir kez sayılır.
- Kayıtlı konum kaynakla çelişiyorsa haritadaki noktayı kaldırırız. Eser dizinde konum bilgisi olmadan kalır. Bu kararların bir kısmını kurumla görüşmeden, masa başı incelemesiyle alırız.

Her nokta için şu hassasiyet düzeylerinden biri belirtilir.

{{precision}}

## 3. Ülke adları

Tüm ülke adlarında Birleşmiş Milletler ve Uluslararası Adalet Divanının kullanımı esas alınır. İlgili durumlar [METHODOLOGY.md](https://github.com/exsitu-org/exsitu/blob/main/METHODOLOGY.md) dosyasında yer alır. Ülkeler eser sayısına göre renklendirilmez. Bugünkü sınırlar çoğu zaman eserlerin yapıldığı dönemdeki sınırlardan farklıdır.

## 4. Tarihler ve edinim yılı

- Tarihler kurumun belirttiği hassasiyetle gösterilir. Tarihsiz eserler görünür kalır.
- Edinim yılı, eserin bugün bulunduğu kurumun koleksiyonuna girdiği yıldır. Her kaynak bunu belirtmez.

## 5. Boşluklar ve sınırlar {#limits}

- Kayıtlarda çoğu zaman belirsiz yerler veya geniş bölgeler belirtilir ya da tarih bilgisi bulunmaz. Kaynağın verdiğinden daha kesin bir bilgi sunmayız.
- Dizin, kayıtların dizine alındığı tarihteki hâlini yansıtır. Kurumun güncel kaydı farklı olabilir.
- Yaylar ve sayılar keşif içindir. Mülkiyet kanıtı ya da provenans araştırması değildir.
- Yapımcıları, koleksiyoncuları, bağışçıları, başlıkları, açıklamaları ve bize ait kategorileri dışarıda bırakırız. Kaynak bağlantısı kurumun kaydına götürür.
- Görseller kurumun sunucusundan yüklenir ve kurumun belirttiği kaynak bilgisiyle gösterilir. Telif koruması süren eserlerde yalnızca envanter numarası görünür.

## 6. Düzeltmeler

Eser sayfasından “Geri bildirim gönder” seçeneğini kullanın veya [contact@exsitu.org](mailto:contact@exsitu.org) adresine envanter numarasını, kurumu ve hatayı yazın. Bildirimi kurumun kendi kaydıyla karşılaştırırız.

## 7. Linked Art ve CIDOC-CRM {#linked-art}

Bağlı veri API’si, CIDOC-CRM üzerine kurulu Linked Art’ı kullanır. Wikidata ve GeoNames tanımlayıcıları, masa başı incelemesinde bir eşleşme bulunduğunda eklenir.

{{linked-art}}

> Kökenden kuruma bağlantı, tarih, güzergâh, aktör ya da neden içermeyen, iki yer arasında bir “Move”dur (taşınma); çünkü kaynak alanları yapım, buluntu ve kullanım yerlerini karıştırır. [API sayfasına](/developers) bakın.
