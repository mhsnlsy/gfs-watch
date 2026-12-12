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
        versionCode = 10
        versionName = "1.7.0"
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
