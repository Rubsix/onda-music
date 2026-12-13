package app.onda.music;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

/** Curvas del mezclador DJ: mismas matemáticas que dibuja la vista en JavaScript. */
public class MixCurvesTest {

    @Test
    public void endpointsPinnedAtZeroAndOne() {
        for (int kind = 0; kind <= 2; kind++) {
            assertEquals(0.0, MixCurves.eval(kind, 0.0), 1e-9);
            assertEquals(1.0, MixCurves.eval(kind, 1.0), 1e-9);
        }
    }

    @Test
    public void linearIsIdentity() {
        assertEquals(0.25, MixCurves.eval(0, 0.25), 1e-9);
        assertEquals(0.75, MixCurves.eval(0, 0.75), 1e-9);
    }

    @Test
    public void softEntryCreepsInSlowly() {
        assertEquals("suave: p²", 0.0625, MixCurves.eval(1, 0.25), 1e-9);
        assertEquals(0.36, MixCurves.eval(1, 0.6), 1e-9);
    }

    @Test
    public void sCurveIsSymmetricSmoothstep() {
        assertEquals(0.5, MixCurves.eval(2, 0.5), 1e-9);
        assertEquals(MixCurves.eval(2, 0.3), 1 - MixCurves.eval(2, 0.7), 1e-9);
    }

    @Test
    public void outOfRangeProgressIsClamped() {
        assertEquals(0.0, MixCurves.eval(0, -0.4), 1e-9);
        assertEquals(1.0, MixCurves.eval(2, 1.3), 1e-9);
    }

    @Test
    public void equalPowerCurveKeepsConstantEnergy() {
        for (double p = 0.05; p < 1.0; p += 0.05) {
            double up = MixCurves.eval(3, p);
            double down = MixCurves.evalDown(3, p);
            assertEquals("energía constante en p=" + p, 1.0, up * up + down * down, 1e-9);
        }
        assertEquals(Math.sin(0.5 * Math.PI / 2), MixCurves.eval(3, 0.5), 1e-9);
        assertEquals(Math.cos(0.5 * Math.PI / 2), MixCurves.evalDown(3, 0.5), 1e-9);
        assertEquals(0.0, MixCurves.evalDown(3, 1.0), 1e-9);
        assertEquals(1.0, MixCurves.evalDown(3, 0.0), 1e-9);
    }

    @Test
    public void mediaClockHoldsFadeProgressWhilePlaybackPositionIsPaused() {
        double beforePause = MixCurves.mediaProgress(10_000, 13_000, 6_000);
        double stillPaused = MixCurves.mediaProgress(10_000, 13_000, 6_000);
        assertEquals(0.5, beforePause, 1e-9);
        assertEquals(beforePause, stillPaused, 1e-9);
        assertEquals(0.0, MixCurves.mediaProgress(10_000, 9_000, 6_000), 1e-9);
        assertEquals(1.0, MixCurves.mediaProgress(10_000, 20_000, 6_000), 1e-9);
    }

    @Test
    public void peakNormalizationPreventsOverUnityDuringEqualPowerFade() {
        for (double p = 0.0; p <= 1.0; p += 0.01) {
            double out = MixCurves.evalDown(3, p);
            double in = MixCurves.eval(3, p);
            double safe = MixCurves.peakNormalization(out, in);
            assertEquals("la suma de picos nunca supera uno", 1.0, (out + in) * safe, 1e-9);
        }
        assertEquals(1.0, MixCurves.peakNormalization(0.0, 1.0), 1e-9);
        assertEquals(1.0, MixCurves.peakNormalization(0.0, 0.0), 1e-9);
    }

    @Test
    public void downRampMatchesOneMinusUpForClassicCurves() {
        for (int kind = 0; kind <= 2; kind++) {
            assertEquals(MixCurves.evalDown(kind, 0.3), 1.0 - MixCurves.eval(kind, 0.3), 1e-9);
            assertEquals(MixCurves.evalDown(kind, 0.8), 1.0 - MixCurves.eval(kind, 0.8), 1e-9);
        }
    }

    @Test
    public void selectorAcceptsEqualPowerKind() {
        assertEquals(3, MixCurves.kind(3, 0));
        assertEquals(0, MixCurves.kind(9, 0));
    }

    @Test
    public void selectorNormalizationFallsBack() {
        assertEquals(1, MixCurves.kind(1, 0));
        assertEquals(0, MixCurves.kind(7, 0));
        assertEquals(2, MixCurves.kind(-3, 2));
    }
}
