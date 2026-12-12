// Yerel dil modeli çekirdeği (engine.cpp). Bütün çağrılar iş parçacığı güvenlidir; üretim tek tek yapılır.
#pragma once
#include <string>

struct GenResult {
    bool ok = false;
    std::string text;
    std::string error;
    std::string stopped;     // eog | limit | cancel | timeout | ctx | error
    int prompt_tokens = 0;
    int reused_tokens = 0;   // önbellekten kullanılan istem belirteci
    int new_tokens = 0;
    long long prefill_ms = 0;
    long long gen_ms = 0;
};

// Boş dönüş = başarılı; değilse Türkçe hata.
std::string engine_load(const std::string & path, int n_ctx, int n_threads);
void engine_free();
void engine_cancel();
// max_tokens = 0: yalnızca istemi işler (önbelleği ısıtmak için).
GenResult engine_generate(const std::string & prompt, int max_tokens, float temperature, int timeout_ms, int seed);
std::string result_json(const GenResult & r);
