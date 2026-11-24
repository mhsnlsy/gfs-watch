package com.muhsin.istanbulhavasi

import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.ProgressBar
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import com.muhsin.istanbulhavasi.widget.WeatherWidgetScheduler

class MainActivity : ComponentActivity() {
    private lateinit var webView: WebView
    private lateinit var progress: ProgressBar
    private lateinit var errorView: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.rgb(7, 21, 33)
        window.navigationBarColor = Color.rgb(7, 21, 33)
        // Migration safety: remove periodic refresh jobs left by previous APKs.
        // The widget now refreshes on USER_PRESENT and explicit widget tap only.
        WeatherWidgetScheduler.cancelObsoleteSchedules(this)

        val root = FrameLayout(this).apply { setBackgroundColor(Color.rgb(7, 21, 33)) }
        webView = WebView(this).apply {
            setBackgroundColor(Color.rgb(7, 21, 33))
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.loadsImagesAutomatically = true
            settings.javaScriptCanOpenWindowsAutomatically = false
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.setSupportMultipleWindows(false)
            settings.mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    val uri = request.url
                    val host = uri.host.orEmpty().lowercase()
                    val internal = host == "istanbulunhavasi.com" ||
                        host == "www.istanbulunhavasi.com" ||
                        host == "gfs-watch-web.muhsin-ulusoy.workers.dev"
                    if (internal) return false
                    if (uri.scheme == "https" || uri.scheme == "http") {
                        runCatching { startActivity(Intent(Intent.ACTION_VIEW, uri)) }
                    }
                    return true
                }
                override fun onPageFinished(view: WebView, url: String) {
                    this@MainActivity.progress.visibility = View.GONE
                    errorView.visibility = View.GONE
                }
                override fun onReceivedError(
                    view: WebView,
                    request: WebResourceRequest,
                    error: WebResourceError
                ) {
                    if (request.isForMainFrame) {
                        this@MainActivity.progress.visibility = View.GONE
                        errorView.visibility = View.VISIBLE
                        errorView.text = "İstanbul Havası bağlantısı kurulamadı.\n\nTekrar denemek için dokun."
                    }
                }
            }
            webChromeClient = WebChromeClient()
            setDownloadListener { url, _, _, _, _ ->
                runCatching { startActivity(Intent(Intent.ACTION_VIEW, android.net.Uri.parse(url))) }
            }
        }
        progress = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            isIndeterminate = true
            progressDrawable?.setTint(Color.rgb(125, 211, 215))
        }
        errorView = TextView(this).apply {
            setTextColor(Color.WHITE)
            textSize = 16f
            gravity = Gravity.CENTER
            setPadding(28, 28, 28, 28)
            setBackgroundColor(Color.rgb(7, 21, 33))
            visibility = View.GONE
            setOnClickListener {
                this@MainActivity.errorView.visibility = View.GONE
                this@MainActivity.progress.visibility = View.VISIBLE
                this@MainActivity.webView.loadUrl(HOME_URL)
            }
        }
        root.addView(webView, FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT
        ))
        root.addView(progress, FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, 5, Gravity.TOP
        ))
        root.addView(errorView, FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT
        ))
        setContentView(root)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (::webView.isInitialized && webView.canGoBack()) webView.goBack() else finish()
            }
        })
        if (savedInstanceState == null) webView.loadUrl(HOME_URL) else webView.restoreState(savedInstanceState)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        if (::webView.isInitialized) webView.saveState(outState)
        super.onSaveInstanceState(outState)
    }

    override fun onDestroy() {
        if (::webView.isInitialized) {
            (webView.parent as? android.view.ViewGroup)?.removeView(webView)
            webView.stopLoading()
            webView.destroy()
        }
        super.onDestroy()
    }

    companion object {
        private const val HOME_URL = "https://istanbulunhavasi.com/"
    }
}
