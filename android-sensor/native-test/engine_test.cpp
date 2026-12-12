// CI denemesi: engine.cpp'yi bilgisayarda küçük bir Qwen modeliyle çalıştırır.
// Kullanım: engine_test model.gguf
// Denetlenenler: yükleme, ChatML istemiyle cevap, istem önbelleğinin yeniden kullanılması, ısıtma (max_tokens=0),
// süre aşımı ve yarım UTF-8 karakter bırakmama.
#include <cstdio>
#include <cstdlib>
#include <string>

#include "../app/src/main/cpp/engine.h"

static int failures = 0;
#define CHECK(cond, msg) do { if (!(cond)) { fprintf(stderr, "FAIL: %s\n", msg); ++failures; } else { fprintf(stderr, "ok: %s\n", msg); } } while (0)

static std::string chatml(const std::string & system, const std::string & user) {
    return "<|im_start|>system\n" + system + "<|im_end|>\n<|im_start|>user\n" + user + "<|im_end|>\n<|im_start|>assistant\n";
}

static bool valid_utf8(const std::string & s) {
    size_t i = 0;
    while (i < s.size()) {
        unsigned char c = s[i];
        int n = (c & 0x80) == 0 ? 1 : (c & 0xE0) == 0xC0 ? 2 : (c & 0xF0) == 0xE0 ? 3 : (c & 0xF8) == 0xF0 ? 4 : 0;
        if (n == 0 || i + n > s.size()) return false;
        for (int k = 1; k < n; ++k) if ((static_cast<unsigned char>(s[i + k]) & 0xC0) != 0x80) return false;
        i += n;
    }
    return true;
}

int main(int argc, char ** argv) {
    if (argc < 2) { fprintf(stderr, "kullanım: %s model.gguf\n", argv[0]); return 2; }
    const std::string err = engine_load(argv[1], 2048, 4);
    CHECK(err.empty(), ("model yüklendi " + err).c_str());
    if (!err.empty()) return 1;

    const std::string system = "Kısa ve Türkçe cevap ver. Veriler:\nGünlük özet:\n- Yarın: en düşük 6, en yüksek 10 °C; yağmur, toplam 8 mm (06–15 arası).\nBalkon: 9 °C.";
    // 1) Isıtma: yalnızca sistem kısmı
    GenResult warm = engine_generate("<|im_start|>system\n" + system + "<|im_end|>\n", 0, 0.4f, 60000, 1);
    CHECK(warm.ok && warm.new_tokens == 0, "ısıtma çalıştı");
    fprintf(stderr, "%s\n", result_json(warm).c_str());

    // 2) Soru: sistem kısmı önbellekten gelmeli
    GenResult a = engine_generate(chatml(system, "Yarın şemsiye alayım mı?"), 80, 0.4f, 120000, 1);
    fprintf(stderr, "%s\n", result_json(a).c_str());
    CHECK(a.ok && !a.text.empty(), "cevap üretildi");
    CHECK(a.reused_tokens >= warm.prompt_tokens - 1, "ısıtılan kısım yeniden kullanıldı");
    CHECK(valid_utf8(a.text), "cevap geçerli UTF-8");
    CHECK(a.text.find("<|im_end|>") == std::string::npos, "bitiş belirteci metne girmedi");

    // 3) Aynı sistemle başka soru: yine önbellek
    GenResult b = engine_generate(chatml(system, "Balkon kaç derece?"), 40, 0.4f, 120000, 2);
    fprintf(stderr, "%s\n", result_json(b).c_str());
    CHECK(b.ok && b.reused_tokens >= warm.prompt_tokens - 1, "ikinci soruda önbellek kullanıldı");

    // 4) Farklı sistem: önbellek baştan
    GenResult c = engine_generate(chatml("Responde siempre en español.", "Hola, ¿qué tal?"), 30, 0.7f, 120000, 3);
    fprintf(stderr, "%s\n", result_json(c).c_str());
    CHECK(c.ok && c.reused_tokens < 10, "farklı istemde önbellek sıfırlandı");

    // 5) Süre aşımı: cevap kesilir ama çökmez, sonra yine çalışır
    GenResult d = engine_generate(chatml(system, "Bana uzun bir hikâye anlat."), 2000, 0.7f, 1500, 4);
    fprintf(stderr, "%s\n", result_json(d).c_str());
    CHECK(!d.ok || d.stopped == "timeout" || d.stopped == "eog", "süre aşımı yakalandı");
    GenResult e = engine_generate(chatml(system, "Balkon kaç derece?"), 20, 0.4f, 120000, 5);
    CHECK(e.ok, "süre aşımından sonra yine çalışıyor");

    engine_free();
    fprintf(stderr, failures ? "engine test FAILED (%d)\n" : "engine test passed\n", failures);
    return failures ? 1 : 0;
}
