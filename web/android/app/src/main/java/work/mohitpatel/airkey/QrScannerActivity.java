package work.mohitpatel.airkey;

import android.content.Intent;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.util.Size;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.TextView;

import androidx.annotation.OptIn;
import androidx.appcompat.app.AppCompatActivity;
import androidx.camera.core.Camera;
import androidx.camera.core.CameraSelector;
import androidx.camera.core.ExperimentalGetImage;
import androidx.camera.core.FocusMeteringAction;
import androidx.camera.core.ImageAnalysis;
import androidx.camera.core.Preview;
import androidx.camera.core.resolutionselector.ResolutionSelector;
import androidx.camera.core.resolutionselector.ResolutionStrategy;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.camera.view.PreviewView;
import androidx.core.content.ContextCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.google.common.util.concurrent.ListenableFuture;
import com.google.mlkit.vision.barcode.BarcodeScanner;
import com.google.mlkit.vision.barcode.BarcodeScannerOptions;
import com.google.mlkit.vision.barcode.BarcodeScanning;
import com.google.mlkit.vision.barcode.common.Barcode;
import com.google.mlkit.vision.common.InputImage;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

public class QrScannerActivity extends AppCompatActivity {
    public static final String EXTRA_QR_DATA = "qr_data";
    public static final String EXTRA_ERROR = "qr_error";
    private static final String TAG = "QrScannerActivity";

    private final AtomicBoolean handled = new AtomicBoolean(false);
    private ExecutorService executor;
    private ProcessCameraProvider cameraProvider;
    private BarcodeScanner scanner;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        applyFullscreen();

        executor = Executors.newSingleThreadExecutor();
        BarcodeScannerOptions options = new BarcodeScannerOptions.Builder()
            .setBarcodeFormats(Barcode.FORMAT_QR_CODE)
            .build();
        scanner = BarcodeScanning.getClient(options);

        // Build sleek Air Key dark UI programmatically (no extra layout XML needed)
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#141414"));

        PreviewView previewView = new PreviewView(this);
        // COMPATIBLE uses TextureView so the live camera feed composites properly inside the View
        // hierarchy on OnePlus / OxygenOS with fullscreen + cutout flags (default SurfaceView can render black).
        previewView.setImplementationMode(PreviewView.ImplementationMode.COMPATIBLE);
        previewView.setScaleType(PreviewView.ScaleType.FILL_CENTER);
        previewView.getPreviewStreamState().observe(this, state ->
            Log.i(TAG, "Preview stream state: " + state)
        );
        root.addView(previewView, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));

        // Center lime HUD reticle box
        int reticlePx = (int) (260 * getResources().getDisplayMetrics().density);
        View reticle = new View(this);
        GradientDrawable border = new GradientDrawable();
        border.setColor(Color.TRANSPARENT);
        border.setStroke((int) (2.5f * getResources().getDisplayMetrics().density), Color.parseColor("#CEEB62"));
        border.setCornerRadius(12 * getResources().getDisplayMetrics().density);
        reticle.setBackground(border);
        FrameLayout.LayoutParams reticleLp = new FrameLayout.LayoutParams(reticlePx, reticlePx, Gravity.CENTER);
        root.addView(reticle, reticleLp);

        // Instruction label
        TextView hint = new TextView(this);
        hint.setText("POINT AT LAPTOP QR CODE");
        hint.setTextColor(Color.parseColor("#F3F0EF"));
        hint.setTextSize(13f);
        hint.setLetterSpacing(0.08f);
        GradientDrawable hintBg = new GradientDrawable();
        hintBg.setColor(Color.parseColor("#CC141414"));
        hintBg.setCornerRadius(8 * getResources().getDisplayMetrics().density);
        hint.setBackground(hintBg);
        int hPad = (int) (16 * getResources().getDisplayMetrics().density);
        int vPad = (int) (8 * getResources().getDisplayMetrics().density);
        hint.setPadding(hPad, vPad, hPad, vPad);
        FrameLayout.LayoutParams hintLp = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.TOP | Gravity.CENTER_HORIZONTAL
        );
        hintLp.topMargin = (int) (64 * getResources().getDisplayMetrics().density);
        root.addView(hint, hintLp);

        // Cancel button
        Button cancelBtn = new Button(this);
        cancelBtn.setText("Cancel Scan");
        cancelBtn.setAllCaps(false);
        cancelBtn.setTextColor(Color.parseColor("#F3F0EF"));
        GradientDrawable btnBg = new GradientDrawable();
        btnBg.setColor(Color.parseColor("#E61C1B1B"));
        btnBg.setStroke((int) (1.5f * getResources().getDisplayMetrics().density), Color.parseColor("#5F5E5E"));
        btnBg.setCornerRadius(8 * getResources().getDisplayMetrics().density);
        cancelBtn.setBackground(btnBg);
        cancelBtn.setPadding(hPad * 2, vPad, hPad * 2, vPad);
        cancelBtn.setOnClickListener(v -> {
            setResult(RESULT_CANCELED);
            finish();
        });
        FrameLayout.LayoutParams btnLp = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL
        );
        btnLp.bottomMargin = (int) (56 * getResources().getDisplayMetrics().density);
        root.addView(cancelBtn, btnLp);

        setContentView(root);
        startCamera(previewView);
    }

    private void applyFullscreen() {
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
            getWindow().setAttributes(lp);
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(lp);
        }
        WindowInsetsControllerCompat c = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (c != null) {
            c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            c.hide(WindowInsetsCompat.Type.systemBars());
        }
    }

    @OptIn(markerClass = ExperimentalGetImage.class)
    private void startCamera(PreviewView previewView) {
        ListenableFuture<ProcessCameraProvider> future = ProcessCameraProvider.getInstance(this);
        future.addListener(() -> {
            try {
                cameraProvider = future.get();
                // Also set a modest resolution on Preview so TextureView buffers stay fast on 50MP sensors
                ResolutionSelector previewSelector = new ResolutionSelector.Builder()
                    .setResolutionStrategy(new ResolutionStrategy(
                        new Size(1280, 720),
                        ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER
                    ))
                    .build();
                Preview preview = new Preview.Builder()
                    .setResolutionSelector(previewSelector)
                    .build();
                preview.setSurfaceProvider(previewView.getSurfaceProvider());

                ResolutionSelector selector = new ResolutionSelector.Builder()
                    .setResolutionStrategy(new ResolutionStrategy(
                        new Size(1280, 720),
                        ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER
                    ))
                    .build();

                ImageAnalysis analysis = new ImageAnalysis.Builder()
                    .setResolutionSelector(selector)
                    .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                    .build();

                analysis.setAnalyzer(executor, imageProxy -> {
                    if (handled.get() || imageProxy.getImage() == null) {
                        imageProxy.close();
                        return;
                    }
                    InputImage image = InputImage.fromMediaImage(
                        imageProxy.getImage(),
                        imageProxy.getImageInfo().getRotationDegrees()
                    );
                    scanner.process(image)
                        .addOnSuccessListener(barcodes -> {
                            for (Barcode barcode : barcodes) {
                                String raw = barcode.getRawValue();
                                if (raw != null && !raw.trim().isEmpty() && handled.compareAndSet(false, true)) {
                                    Log.i(TAG, "QR detected, len=" + raw.length());
                                    Intent result = new Intent();
                                    result.putExtra(EXTRA_QR_DATA, raw);
                                    setResult(RESULT_OK, result);
                                    runOnUiThread(this::finish);
                                    return;
                                }
                            }
                        })
                        .addOnCompleteListener(task -> imageProxy.close());
                });

                cameraProvider.unbindAll();
                Camera cam = cameraProvider.bindToLifecycle(
                    this,
                    CameraSelector.DEFAULT_BACK_CAMERA,
                    preview,
                    analysis
                );

                // Tap-to-focus on preview for glossy laptop screens
                previewView.setOnTouchListener((v, event) -> {
                    try {
                        cam.getCameraControl().startFocusAndMetering(
                            new FocusMeteringAction.Builder(
                                previewView.getMeteringPointFactory().createPoint(event.getX(), event.getY())
                            ).build()
                        );
                    } catch (Exception ignored) {}
                    return false;
                });
            } catch (Exception e) {
                Log.e(TAG, "Camera start failed", e);
                Intent err = new Intent();
                err.putExtra(EXTRA_ERROR, e.getMessage());
                setResult(RESULT_CANCELED, err);
                finish();
            }
        }, ContextCompat.getMainExecutor(this));
    }

    @Override
    protected void onDestroy() {
        try {
            if (cameraProvider != null) cameraProvider.unbindAll();
        } catch (Exception ignored) {}
        try {
            if (scanner != null) scanner.close();
        } catch (Exception ignored) {}
        if (executor != null) executor.shutdown();
        super.onDestroy();
    }
}
