package work.mohitpatel.airkey;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothSocket;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.util.Log;
import android.view.HapticFeedbackConstants;
import android.view.View;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(
    name = "BluetoothRfcomm",
    permissions = {
        @Permission(strings = { Manifest.permission.CAMERA }, alias = "camera"),
        @Permission(
            strings = {
                Manifest.permission.BLUETOOTH_CONNECT,
                Manifest.permission.BLUETOOTH_SCAN
            },
            alias = "bluetooth"
        )
    }
)
public class BluetoothRfcommPlugin extends Plugin {
    private static final String TAG = "BluetoothRfcomm";
    private final ExecutorService executor = Executors.newCachedThreadPool();

    private BluetoothSocket socket;
    private OutputStreamWriter writer;
    private volatile boolean reading = false;
    private ClipboardManager clipboardManager;
    private String lastClipboardText = "";
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ClipboardManager.OnPrimaryClipChangedListener clipListener =
        this::checkClipboardAndNotify;

    @Override
    public void load() {
        super.load();
        mainHandler.post(() -> {
            clipboardManager = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
            if (clipboardManager != null) {
                clipboardManager.addPrimaryClipChangedListener(clipListener);
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        if (clipboardManager != null) {
            try {
                clipboardManager.removePrimaryClipChangedListener(clipListener);
            } catch (Exception ignored) {}
        }
        super.handleOnDestroy();
    }

    public void checkClipboardAndNotify() {
        mainHandler.post(() -> {
            try {
                if (clipboardManager == null) {
                    clipboardManager = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
                }
                if (clipboardManager == null || !clipboardManager.hasPrimaryClip()) return;
                ClipData clip = clipboardManager.getPrimaryClip();
                if (clip == null || clip.getItemCount() == 0) return;
                CharSequence cs = clip.getItemAt(0).coerceToText(getContext());
                if (cs == null) return;
                String text = cs.toString();
                if (text.isEmpty() || text.length() > 100_000) return;
                if (text.equals(lastClipboardText)) return;
                lastClipboardText = text;
                JSObject evt = new JSObject();
                evt.put("text", text);
                notifyListeners("clipboardChanged", evt);
            } catch (Exception e) {
                Log.d(TAG, "Clipboard read skipped", e);
            }
        });
    }

    @PluginMethod
    public void setClipboard(PluginCall call) {
        String text = call.getString("text");
        if (text == null) {
            call.resolve();
            return;
        }
        mainHandler.post(() -> {
            try {
                if (clipboardManager == null) {
                    clipboardManager = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
                }
                if (clipboardManager != null) {
                    lastClipboardText = text;
                    clipboardManager.setPrimaryClip(ClipData.newPlainText("AirKey", text));
                }
            } catch (Exception e) {
                Log.w(TAG, "Clipboard write failed", e);
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void checkClipboard(PluginCall call) {
        checkClipboardAndNotify();
        call.resolve();
    }

    @PluginMethod
    public void ensureCameraPermission(PluginCall call) {
        if (getPermissionState("camera") == PermissionState.GRANTED) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("camera", call, "cameraPermCallback");
    }

    @PermissionCallback
    private void cameraPermCallback(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", getPermissionState("camera") == PermissionState.GRANTED);
        call.resolve(ret);
    }

    @PluginMethod
    public void scanQr(PluginCall call) {
        if (getPermissionState("camera") != PermissionState.GRANTED) {
            requestPermissionForAlias("camera", call, "scanQrPermCallback");
            return;
        }
        launchQrScanner(call);
    }

    @PermissionCallback
    private void scanQrPermCallback(PluginCall call) {
        if (getPermissionState("camera") != PermissionState.GRANTED) {
            call.reject("Camera permission is required to scan the QR code.");
            return;
        }
        launchQrScanner(call);
    }

    private void launchQrScanner(PluginCall call) {
        Intent intent = new Intent(getContext(), QrScannerActivity.class);
        startActivityForResult(call, intent, "qrScanResult");
    }

    @ActivityCallback
    private void qrScanResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (result.getResultCode() == Activity.RESULT_OK && data != null) {
            String raw = data.getStringExtra(QrScannerActivity.EXTRA_QR_DATA);
            if (raw != null && !raw.isEmpty()) {
                JSObject ret = new JSObject();
                ret.put("value", raw);
                call.resolve(ret);
                return;
            }
        }
        String err = data != null ? data.getStringExtra(QrScannerActivity.EXTRA_ERROR) : null;
        if (err != null && !err.isEmpty()) {
            call.reject("QR Scanner error: " + err);
        } else {
            JSObject ret = new JSObject();
            ret.put("cancelled", true);
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void connect(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            getPermissionState("bluetooth") != PermissionState.GRANTED) {
            requestPermissionForAlias("bluetooth", call, "btPermCallback");
            return;
        }
        performConnect(call);
    }

    @PermissionCallback
    private void btPermCallback(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            getPermissionState("bluetooth") != PermissionState.GRANTED) {
            call.reject("Bluetooth permission is required.");
            return;
        }
        performConnect(call);
    }

    @SuppressLint("MissingPermission")
    private void performConnect(PluginCall call) {
        String addr = call.getString("addr");
        int channel = call.getInt("channel", 4);
        String uuidStr = call.getString("uuid", "00001101-0000-1000-8000-00805F9B34FB");

        if (addr == null || addr.trim().isEmpty()) {
            call.reject("Missing Bluetooth MAC address");
            return;
        }

        executor.execute(() -> {
            closeInternal();
            try {
                BluetoothManager bm = (BluetoothManager) getContext().getSystemService(Context.BLUETOOTH_SERVICE);
                BluetoothAdapter adapter = bm != null ? bm.getAdapter() : null;
                if (adapter == null || !adapter.isEnabled()) {
                    call.reject("Please enable Bluetooth on your phone.");
                    return;
                }

                adapter.cancelDiscovery();
                BluetoothDevice device = adapter.getRemoteDevice(addr.trim().toUpperCase());
                BluetoothSocket sock = null;
                Exception channelEx = null;

                // Try direct RFCOMM channel first (Python AF_BLUETOOTH on Windows binds raw channel without SDP UUID)
                try {
                    Log.i(TAG, "Trying direct RFCOMM channel " + channel + " to " + addr);
                    Method m = device.getClass().getMethod("createRfcommSocket", int.class);
                    sock = (BluetoothSocket) m.invoke(device, channel);
                    sock.connect();
                } catch (Exception ex) {
                    channelEx = ex;
                    Log.w(TAG, "Direct RFCOMM channel failed, trying SPP UUID fallback", ex);
                    if (sock != null) {
                        try { sock.close(); } catch (Exception ignored) {}
                    }
                    try {
                        sock = device.createRfcommSocketToServiceRecord(UUID.fromString(uuidStr));
                        sock.connect();
                    } catch (Exception uuidEx) {
                        if (sock != null) {
                            try { sock.close(); } catch (Exception ignored) {}
                        }
                        throw new Exception("ch" + channel + ": " + channelEx.getMessage() + " | uuid: " + uuidEx.getMessage());
                    }
                }

                socket = sock;
                writer = new OutputStreamWriter(sock.getOutputStream(), StandardCharsets.UTF_8);
                reading = true;
                Log.i(TAG, "Bluetooth RFCOMM connected to " + addr);

                BluetoothSocket finalSock = sock;
                executor.execute(() -> {
                    try {
                        BufferedReader reader = new BufferedReader(
                            new InputStreamReader(finalSock.getInputStream(), StandardCharsets.UTF_8)
                        );
                        while (reading) {
                            String line = reader.readLine();
                            if (line == null) break;
                            if (!line.trim().isEmpty()) {
                                JSObject evt = new JSObject();
                                evt.put("data", line);
                                notifyListeners("btMessage", evt);
                            }
                        }
                    } catch (Exception e) {
                        Log.w(TAG, "BT reader closed", e);
                    } finally {
                        boolean unexpected = reading && socket == finalSock;
                        if (socket == finalSock) {
                            closeInternal();
                        }
                        if (unexpected) {
                            notifyListeners("btDisconnected", new JSObject());
                        }
                    }
                });

                call.resolve();
            } catch (Exception e) {
                Log.e(TAG, "BT connect failed", e);
                closeInternal();
                call.reject("Bluetooth failed (make sure laptop server is running & paired): " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void send(PluginCall call) {
        String packet = call.getString("packet");
        if (packet == null) {
            call.reject("Missing packet");
            return;
        }
        OutputStreamWriter w = writer;
        if (w == null) {
            call.reject("Bluetooth not connected");
            return;
        }
        executor.execute(() -> {
            try {
                synchronized (this) {
                    w.write(packet);
                    w.flush();
                }
                call.resolve();
            } catch (Exception e) {
                closeInternal();
                call.reject("Bluetooth send failed: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        closeInternal();
        call.resolve();
    }

    @PluginMethod
    public void vibrate(PluginCall call) {
        int durationMs = call.getInt("durationMs", 18);
        durationMs = Math.max(5, Math.min(durationMs, 80));
        try {
            Vibrator vibrator = null;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                VibratorManager vm = (VibratorManager) getContext().getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
                if (vm != null) {
                    vibrator = vm.getDefaultVibrator();
                }
            } else {
                vibrator = (Vibrator) getContext().getSystemService(Context.VIBRATOR_SERVICE);
            }

            if (vibrator != null && vibrator.hasVibrator()) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    vibrator.vibrate(
                        VibrationEffect.createOneShot(durationMs, VibrationEffect.DEFAULT_AMPLITUDE)
                    );
                } else {
                    vibrator.vibrate(durationMs);
                }
            } else {
                View webView = getBridge() != null ? getBridge().getWebView() : null;
                if (webView != null) {
                    final View target = webView;
                    target.post(() -> target.performHapticFeedback(
                        HapticFeedbackConstants.KEYBOARD_TAP,
                        HapticFeedbackConstants.FLAG_IGNORE_VIEW_SETTING
                    ));
                }
            }
        } catch (Exception e) {
            Log.d(TAG, "Haptic feedback unavailable", e);
        }
        call.resolve();
    }

    private synchronized void closeInternal() {
        reading = false;
        if (writer != null) {
            try { writer.close(); } catch (Exception ignored) {}
            writer = null;
        }
        if (socket != null) {
            try { socket.close(); } catch (Exception ignored) {}
            socket = null;
        }
    }
}
