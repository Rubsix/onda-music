package app.onda.music;

import androidx.annotation.NonNull;
import androidx.media3.common.C;
import androidx.media3.common.audio.AudioProcessor;
import androidx.media3.common.audio.BaseAudioProcessor;
import androidx.media3.common.util.UnstableApi;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;

/**
 * Filtro de agudos del Mezclador DJ (pasa-bajas de un polo con mezcla seco/filtrado).
 * Durante una transición, la baraja que SALE cierra sus agudos mientras la baraja que
 * ENTRA se abre desde "apagada" hacia cristalina: el clásico intercambio de filtro.
 *
 * blend = 0 → señal intacta (salida bit-transparente).
 * blend = 1 → salida 100 % filtrada (~2.4 kHz de corte → percibida como "sorda").
 * Los cambios se actualizan por bloque gracias a un campo volátil.
 *
 * Como el procesador Spatial8d, permanece siempre activo para audio estéreo de 16 bits
 * y copia tal cual cuando blend = 0.
 */
@UnstableApi
public class MixFilterAudioProcessor extends BaseAudioProcessor {

    /** Corte objetivo (Hz): bajo para que el "apagado" se note, alto para no deformar voces. */
    static final int CUTOFF_HZ = 2400;

    /** Corte objetivo (Hz) del pasa-altos de la etapa DJ: barre graves al transicionar. */
    static final int HP_HZ = 240;

    private volatile float blend;
    private volatile float hpBlend;
    private int sampleRate = 44100;
    private float lastL, lastR;
    private float hpStateL, hpStateR;

    /** 0 = intacto, 1 = completamente filtrado. Llamado desde el latido del mezclador. */
    public void setBlend(float value) {
        blend = Math.max(0f, Math.min(1f, value));
    }

    /** Pasa-altos: 0 = intacto, 1 = fuerte barrido que saca los graves (modo DJ). */
    public void setHpBlend(float value) {
        hpBlend = Math.max(0f, Math.min(1f, value));
    }

    /** Coeficiente del pasa-altos (mismo polo: la réplica en pasa-altos es señal − pasa-bajas). */
    static double hpAlpha(int sampleRate, int cutoffHz) {
        return poleAlpha(sampleRate, cutoffHz);
    }

    /** Para las pruebas: coeficiente precalculeable del polo. */
    static double poleAlpha(int sampleRate, int cutoffHz) {
        double rc = 1.0 / (2.0 * Math.PI * cutoffHz);
        double dt = 1.0 / sampleRate;
        return dt / (rc + dt);
    }

    @Override
    @NonNull
    protected AudioFormat onConfigure(@NonNull AudioFormat inputAudioFormat) {
        if (inputAudioFormat.encoding != C.ENCODING_PCM_16BIT || inputAudioFormat.channelCount != 2) {
            return AudioFormat.NOT_SET;
        }
        sampleRate = inputAudioFormat.sampleRate;
        return inputAudioFormat;
    }

    @Override
    public void queueInput(@NonNull ByteBuffer inputBuffer) {
        int remaining = inputBuffer.remaining();
        if (remaining == 0) return;
        ByteBuffer out = replaceOutputBuffer(remaining).order(ByteOrder.nativeOrder());
        float mix = blend;
        float hpm = hpBlend;
        if (mix <= 0.0001f && hpm <= 0.0001f) {
            out.put(inputBuffer);
            out.flip();
            return;
        }
        double alpha = poleAlpha(sampleRate, CUTOFF_HZ);
        double alphaHp = hpAlpha(sampleRate, HP_HZ);
        float pass = (float) alpha;
        float passHp = (float) alphaHp;
        float lp = lastL, rp = lastR;
        float hl = hpStateL, hr = hpStateR;
        while (inputBuffer.remaining() >= 4) {
            short l = inputBuffer.getShort();
            short r = inputBuffer.getShort();
            float xl = l, xr = r;
            if (hpm > 0.0001f) {
                // Pasa-altos de un polo: señal − su versión pasa-bajas (~240 Hz).
                hl += passHp * (xl - hl);
                hr += passHp * (xr - hr);
                xl = xl * (1 - hpm) + (xl - hl) * hpm;
                xr = xr * (1 - hpm) + (xr - hr) * hpm;
            }
            lp = lp + pass * (xl - lp);
            rp = rp + pass * (xr - rp);
            int wl = (int) Math.round(xl * (1 - mix) + lp * mix);
            int wr = (int) Math.round(xr * (1 - mix) + rp * mix);
            out.putShort((short) Math.max(Short.MIN_VALUE, Math.min(Short.MAX_VALUE, wl)));
            out.putShort((short) Math.max(Short.MIN_VALUE, Math.min(Short.MAX_VALUE, wr)));
        }
        lastL = lp;
        lastR = rp;
        hpStateL = hl;
        hpStateR = hr;
        out.flip();
    }

    @Override
    protected void onReset() {
        lastL = 0;
        lastR = 0;
        hpStateL = 0;
        hpStateR = 0;
        blend = 0;
        hpBlend = 0;
    }
}
