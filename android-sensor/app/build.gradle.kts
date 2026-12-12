plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}
android {
    namespace = "com.muhsin.icsensor"
    compileSdk = 36
    defaultConfig {
        applicationId = "com.muhsin.icsensor"
        minSdk = 26
        targetSdk = 35
        versionCode = 9
        versionName = "1.6.0"
        // Yerel yapay zekâ (llama.cpp) yalnızca 64 bit ARM telefonlar için derlenir.
        ndk { abiFilters += listOf("arm64-v8a") }
        externalNativeBuild {
            cmake {
                arguments += listOf("-DCMAKE_BUILD_TYPE=Release", "-DANDROID_STL=c++_static")
                cppFlags += listOf("-O3")
            }
        }
    }
    // NDK ve CMake sürümü derleme makinesinde kurulu olandan seçilir (CI: -Pndk.version=… -Pcmake.version=…).
    (findProperty("ndk.version") as String?)?.let { ndkVersion = it }
    externalNativeBuild {
        cmake {
            path = file("src/main/cpp/CMakeLists.txt")
            (findProperty("cmake.version") as String?)?.let { version = it }
        }
    }
    // Sabit imza anahtarı: her derleme aynı imzayı taşır, böylece yeni sürüm eskisinin üstüne kurulabilir.
    signingConfigs {
        getByName("debug") {
            storeFile = rootProject.file("debug.keystore")
            storePassword = "android"
            keyAlias = "androiddebugkey"
            keyPassword = "android"
        }
    }
    buildTypes {
        release { isMinifyEnabled = false }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}
// Uygulama kodu bilerek bağımlılıksız: yalnızca Android çerçevesi (BLE + HttpURLConnection).
dependencies {
    testImplementation("junit:junit:4.13.2")
}
