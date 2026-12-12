// JNI katmanı: Kotlin LocalLlm nesnesi ↔ engine.cpp. Metinler UTF-8 bayt dizisi olarak taşınır
// (JNI'nin "modified UTF-8" dönüşümü emojide bozulur).
#include <jni.h>
#include <string>

#include "engine.h"

namespace {
std::string from_bytes(JNIEnv * env, jbyteArray arr) {
    if (!arr) return {};
    const jsize n = env->GetArrayLength(arr);
    std::string s(static_cast<size_t>(n), '\0');
    if (n > 0) env->GetByteArrayRegion(arr, 0, n, reinterpret_cast<jbyte *>(&s[0]));
    return s;
}

jbyteArray to_bytes(JNIEnv * env, const std::string & s) {
    jbyteArray arr = env->NewByteArray(static_cast<jsize>(s.size()));
    if (arr && !s.empty()) env->SetByteArrayRegion(arr, 0, static_cast<jsize>(s.size()), reinterpret_cast<const jbyte *>(s.data()));
    return arr;
}
}  // namespace

extern "C" JNIEXPORT jbyteArray JNICALL
Java_com_muhsin_icsensor_LocalLlm_nativeLoad(JNIEnv * env, jobject, jbyteArray path, jint n_ctx, jint n_threads) {
    return to_bytes(env, engine_load(from_bytes(env, path), n_ctx, n_threads));
}

extern "C" JNIEXPORT void JNICALL
Java_com_muhsin_icsensor_LocalLlm_nativeFree(JNIEnv *, jobject) { engine_free(); }

extern "C" JNIEXPORT void JNICALL
Java_com_muhsin_icsensor_LocalLlm_nativeCancel(JNIEnv *, jobject) { engine_cancel(); }

extern "C" JNIEXPORT jbyteArray JNICALL
Java_com_muhsin_icsensor_LocalLlm_nativeGenerate(JNIEnv * env, jobject, jbyteArray prompt, jint max_tokens,
                                                 jfloat temperature, jint timeout_ms, jint seed) {
    return to_bytes(env, result_json(engine_generate(from_bytes(env, prompt), max_tokens, temperature, timeout_ms, seed)));
}
