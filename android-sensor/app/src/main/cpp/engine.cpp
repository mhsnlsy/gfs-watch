// Sensör Köprüsü: telefonda internetsiz çalışan küçük dil modeli (llama.cpp) çekirdeği.
//
// Tek model, tek bağlam, tek sıra (seq 0). Kotlin tarafı istemi (ChatML) hazırlar ve çağrıları sıraya koyar.
// Önbellek: son işlenen belirteçler tutulur; yeni istem aynı başlangıcı paylaşıyorsa yalnızca farklı kısım
// işlenir. Hava bağlamı önden (sabit) arkaya (canlı) dizildiği için soru gelince birkaç satır işlemek yeter.
// JNI'den bağımsızdır; CI'da bilgisayarda küçük bir modelle denenir (engine_test.cpp).
#include "engine.h"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstdio>
#include <mutex>
#include <string>
#include <vector>

#include "llama.h"

#ifdef __ANDROID__
#include <android/log.h>
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, "LocalLlm", __VA_ARGS__)
#define LOGW(...) __android_log_print(ANDROID_LOG_WARN, "LocalLlm", __VA_ARGS__)
#else
#define LOGI(...) do { fprintf(stderr, __VA_ARGS__); fputc('\n', stderr); } while (0)
#define LOGW(...) do { fprintf(stderr, __VA_ARGS__); fputc('\n', stderr); } while (0)
#endif

namespace {

std::mutex g_mutex;
llama_model * g_model = nullptr;
llama_context * g_ctx = nullptr;
const llama_vocab * g_vocab = nullptr;
std::vector<llama_token> g_cached;  // KV önbelleğindeki belirteçler (sıra 0, konum 0'dan)
std::atomic<bool> g_cancel{false};
std::atomic<long long> g_deadline_ms{0};

long long now_ms() {
    using namespace std::chrono;
    return duration_cast<milliseconds>(steady_clock::now().time_since_epoch()).count();
}

bool abort_cb(void *) {
    if (g_cancel.load()) return true;
    const long long d = g_deadline_ms.load();
    return d > 0 && now_ms() > d;
}

void log_cb(ggml_log_level level, const char * text, void *) {
    if (level >= GGML_LOG_LEVEL_WARN) LOGW("%s", text);
}

std::string json_escape(const std::string & s) {
    std::string out;
    out.reserve(s.size() + 16);
    for (unsigned char c : s) {
        switch (c) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (c < 0x20) { char b[8]; snprintf(b, sizeof b, "\\u%04x", c); out += b; }
                else out += static_cast<char>(c);
        }
    }
    return out;
}

// Tamamlanmamış çok baytlı UTF-8 karakterini (sondaki) ayırır: kesik metin gönderilmesin.
size_t utf8_complete_len(const std::string & s) {
    size_t i = s.size();
    int back = 0;
    while (i > 0 && back < 4) {
        unsigned char c = static_cast<unsigned char>(s[i - 1]);
        if ((c & 0xC0) == 0x80) { --i; ++back; continue; }
        int need = (c & 0x80) == 0 ? 1 : (c & 0xE0) == 0xC0 ? 2 : (c & 0xF0) == 0xE0 ? 3 : (c & 0xF8) == 0xF0 ? 4 : 1;
        return (back + 1 >= need) ? s.size() : i - 1;
    }
    return s.size();
}

void free_all() {
    if (g_ctx) { llama_free(g_ctx); g_ctx = nullptr; }
    if (g_model) { llama_model_free(g_model); g_model = nullptr; }
    g_vocab = nullptr;
    g_cached.clear();
}

// tokens[from..] kısmını konum `from`dan başlayarak işler; son belirtecin çıktısını açar.
int decode_range(llama_batch_ext * batch, const std::vector<llama_token> & tokens, size_t from) {
    const size_t n_batch = llama_n_batch(g_ctx);
    size_t i = from;
    while (i < tokens.size()) {
        const size_t end = std::min(tokens.size(), i + n_batch);
        llama_batch_ext_clear(batch);
        for (size_t k = i; k < end; ++k) {
            const int32_t idx = llama_batch_ext_add_token(batch, 0, tokens[k]);
            if (idx < 0) return -100 + idx;
            const llama_pos pos = static_cast<llama_pos>(k);
            llama_batch_ext_set_pos(batch, idx, &pos);
        }
        llama_batch_ext_set_output_logits(batch, static_cast<int32_t>(end - i - 1), true);
        const int ret = llama_process(g_ctx, LLAMA_PROCESS_TYPE_DECODE, batch);
        if (ret != 0) return ret;
        i = end;
    }
    return 0;
}

}  // namespace

std::string engine_load(const std::string & path, int n_ctx, int n_threads) {
    std::lock_guard<std::mutex> lock(g_mutex);
    free_all();
    static bool backend_ready = false;
    if (!backend_ready) {
        llama_log_set(log_cb, nullptr);
        llama_backend_init();
        backend_ready = true;
    }
    llama_model_params mp = llama_model_default_params();
    mp.n_gpu_layers = 0;
    g_model = llama_model_load_from_file(path.c_str(), mp);
    if (!g_model) return "model dosyası açılamadı";

    llama_context_params cp = llama_context_default_params();
    cp.n_ctx = static_cast<uint32_t>(n_ctx);
    cp.n_batch = 512;
    cp.n_ubatch = 512;
    cp.n_threads = n_threads;
    cp.n_threads_batch = n_threads;
    cp.abort_callback = abort_cb;
    cp.abort_callback_data = nullptr;
    g_ctx = llama_init_from_model(g_model, cp);
    if (!g_ctx) { free_all(); return "bağlam kurulamadı (bellek yetmedi olabilir)"; }
    g_vocab = llama_model_get_vocab(g_model);
    char desc[128] = {0};
    llama_model_desc(g_model, desc, sizeof desc);
    LOGI("model hazır: %s, n_ctx=%d, threads=%d", desc, n_ctx, n_threads);
    return "";
}

void engine_free() {
    std::lock_guard<std::mutex> lock(g_mutex);
    free_all();
}

void engine_cancel() { g_cancel.store(true); }

static GenResult fail(const std::string & error) {
    GenResult r;
    r.ok = false;
    r.error = error;
    return r;
}

GenResult engine_generate(const std::string & prompt, int max_tokens, float temperature, int timeout_ms, int seed) {
    std::lock_guard<std::mutex> lock(g_mutex);
    if (!g_ctx) return fail("model yüklü değil");
    g_cancel.store(false);
    g_deadline_ms.store(timeout_ms > 0 ? now_ms() + timeout_ms : 0);

    const int n = -llama_tokenize(g_vocab, prompt.c_str(), static_cast<int32_t>(prompt.size()), nullptr, 0, false, true);
    if (n <= 0) return fail("istem belirteçlere ayrılamadı");
    std::vector<llama_token> tokens(static_cast<size_t>(n));
    if (llama_tokenize(g_vocab, prompt.c_str(), static_cast<int32_t>(prompt.size()), tokens.data(), n, false, true) < 0) {
        return fail("istem belirteçlere ayrılamadı");
    }
    const int n_ctx = static_cast<int>(llama_n_ctx(g_ctx));
    if (static_cast<int>(tokens.size()) + 8 >= n_ctx) {
        return fail("istem çok uzun (" + std::to_string(tokens.size()) + " belirteç)");
    }

    // Ortak başlangıç: önbellekte kalanı kullan, gerisini sil. En az bir belirteç yeniden işlenir (çıktı için).
    size_t common = 0;
    while (common < g_cached.size() && common < tokens.size() && g_cached[common] == tokens[common]) ++common;
    if (common == tokens.size()) --common;
    llama_memory_t mem = llama_get_memory(g_ctx);
    if (!llama_memory_seq_rm(mem, 0, static_cast<llama_pos>(common), -1)) {
        llama_memory_clear(mem, false);
        common = 0;
    }
    g_cached.resize(common);

    GenResult r;
    r.prompt_tokens = static_cast<int>(tokens.size());
    r.reused_tokens = static_cast<int>(common);
    llama_batch_ext * batch = llama_batch_ext_init(g_ctx);
    const long long t0 = now_ms();
    int ret = decode_range(batch, tokens, common);
    const long long t1 = now_ms();
    r.prefill_ms = t1 - t0;
    if (ret != 0) {
        llama_batch_ext_free(batch);
        llama_memory_clear(mem, false);
        g_cached.clear();
        g_deadline_ms.store(0);
        return fail(abort_cb(nullptr) || ret == 2 ? "süre doldu ya da iptal edildi" : "istem işlenemedi (" + std::to_string(ret) + ")");
    }
    g_cached = tokens;

    std::string text;
    std::string stopped = "limit";
    int generated = 0;
    if (max_tokens > 0) {
        llama_sampler * smpl = llama_sampler_chain_init(llama_sampler_chain_default_params());
        llama_sampler_chain_add(smpl, llama_sampler_init_penalties(llama_vocab_n_tokens(g_vocab), 64, 1.05f, 0.0f, 0.0f));
        llama_sampler_chain_add(smpl, llama_sampler_init_top_k(20));
        llama_sampler_chain_add(smpl, llama_sampler_init_top_p(0.8f, 1));
        llama_sampler_chain_add(smpl, llama_sampler_init_temp(temperature));
        llama_sampler_chain_add(smpl, llama_sampler_init_dist(static_cast<uint32_t>(seed)));
        while (generated < max_tokens) {
            if (abort_cb(nullptr)) { stopped = g_cancel.load() ? "cancel" : "timeout"; break; }
            const llama_token tok = llama_sampler_sample(smpl, g_ctx, -1);
            if (llama_vocab_is_eog(g_vocab, tok)) { stopped = "eog"; break; }
            char buf[256];
            const int len = llama_token_to_piece(g_vocab, tok, buf, sizeof buf, 0, false);
            if (len > 0) text.append(buf, static_cast<size_t>(len));
            ++generated;
            if (generated >= max_tokens) break;
            if (static_cast<int>(g_cached.size()) + 2 >= n_ctx) { stopped = "ctx"; break; }
            llama_batch_ext_clear(batch);
            const int32_t idx = llama_batch_ext_add_token(batch, 0, tok);
            const llama_pos pos = static_cast<llama_pos>(g_cached.size());
            llama_batch_ext_set_pos(batch, idx, &pos);
            llama_batch_ext_set_output_logits(batch, idx, true);
            ret = llama_process(g_ctx, LLAMA_PROCESS_TYPE_DECODE, batch);
            if (ret != 0) { stopped = abort_cb(nullptr) ? (g_cancel.load() ? "cancel" : "timeout") : "error"; break; }
            g_cached.push_back(tok);
        }
        llama_sampler_free(smpl);
        // Yarıda kalmış KV durumu güvenilir değil: hata ya da iptal sonrası önbelleği bırak.
        if (stopped == "error" || stopped == "cancel" || stopped == "timeout") {
            llama_memory_clear(mem, false);
            g_cached.clear();
        }
    }
    r.gen_ms = now_ms() - t1;
    llama_batch_ext_free(batch);
    g_deadline_ms.store(0);

    text.resize(utf8_complete_len(text));
    r.ok = true;
    r.text = text;
    r.new_tokens = generated;
    r.stopped = stopped;
    return r;
}

std::string result_json(const GenResult & r) {
    if (!r.ok) return "{\"ok\":false,\"error\":\"" + json_escape(r.error) + "\"}";
    std::string out = "{\"ok\":true,\"text\":\"" + json_escape(r.text) + "\"";
    out += ",\"prompt_tokens\":" + std::to_string(r.prompt_tokens);
    out += ",\"reused_tokens\":" + std::to_string(r.reused_tokens);
    out += ",\"new_tokens\":" + std::to_string(r.new_tokens);
    out += ",\"prefill_ms\":" + std::to_string(r.prefill_ms);
    out += ",\"gen_ms\":" + std::to_string(r.gen_ms);
    out += ",\"stopped\":\"" + r.stopped + "\"}";
    return out;
}
