// Puente JNI entre PitchShiftAudioProcessor (Java) y RubberBandLiveShifter.
//
// El desplazador recibe y devuelve exactamente getBlockSize() marcos por llamada,
// con un retardo fijo (getStartDelay()). Java acumula los bloques, compensa ese
// retardo y decide cuándo hace falta procesar; aquí solo se desentrelaza y se llama
// a Rubber Band. Nada en shift() reserva memoria: los búferes se crean una vez.

#include <jni.h>

#include <algorithm>
#include <memory>
#include <new>
#include <vector>

#include "rubberband/rubberband/RubberBandLiveShifter.h"

using RubberBand::RubberBandLiveShifter;

namespace {

struct Shifter {
    std::unique_ptr<RubberBandLiveShifter> engine;
    int channels = 0;
    int block = 0;
    std::vector<std::vector<float>> in, out;
    std::vector<float *> inPtr, outPtr;
};

Shifter *fromHandle(jlong handle) { return reinterpret_cast<Shifter *>(handle); }

}  // namespace

extern "C" {

JNIEXPORT jlong JNICALL
Java_app_onda_music_PitchShiftAudioProcessor_nativeCreate(JNIEnv *, jclass, jint sampleRate, jint channels) {
    if (sampleRate <= 0 || channels < 1 || channels > 2) return 0;
    auto *shifter = new (std::nothrow) Shifter();
    if (!shifter) return 0;
    // Ventana media: mejor resolución en graves que la corta, a costa de algo más de
    // retardo (compensado en Java). Formantes preservados: la voz no suena a ardilla
    // ni a gigante. En estéreo, canales juntos: la imagen no se ensancha ni se desfasa.
    RubberBandLiveShifter::Options options = RubberBandLiveShifter::OptionWindowMedium
            | RubberBandLiveShifter::OptionFormantPreserved
            | (channels == 2 ? RubberBandLiveShifter::OptionChannelsTogether
                             : RubberBandLiveShifter::OptionChannelsApart);
    try {
        shifter->engine.reset(new RubberBandLiveShifter(
                static_cast<size_t>(sampleRate), static_cast<size_t>(channels), options));
    } catch (...) {
        delete shifter;
        return 0;
    }
    shifter->channels = channels;
    shifter->block = static_cast<int>(shifter->engine->getBlockSize());
    shifter->in.assign(channels, std::vector<float>(shifter->block, 0.f));
    shifter->out.assign(channels, std::vector<float>(shifter->block, 0.f));
    for (int c = 0; c < channels; ++c) {
        shifter->inPtr.push_back(shifter->in[c].data());
        shifter->outPtr.push_back(shifter->out[c].data());
    }
    return reinterpret_cast<jlong>(shifter);
}

JNIEXPORT jint JNICALL
Java_app_onda_music_PitchShiftAudioProcessor_nativeBlockSize(JNIEnv *, jclass, jlong handle) {
    Shifter *shifter = fromHandle(handle);
    return shifter ? shifter->block : 0;
}

JNIEXPORT jint JNICALL
Java_app_onda_music_PitchShiftAudioProcessor_nativeStartDelay(JNIEnv *, jclass, jlong handle) {
    Shifter *shifter = fromHandle(handle);
    return shifter ? static_cast<jint>(shifter->engine->getStartDelay()) : 0;
}

JNIEXPORT void JNICALL
Java_app_onda_music_PitchShiftAudioProcessor_nativeSetPitch(JNIEnv *, jclass, jlong handle, jdouble scale) {
    Shifter *shifter = fromHandle(handle);
    if (shifter && scale > 0) shifter->engine->setPitchScale(scale);
}

JNIEXPORT void JNICALL
Java_app_onda_music_PitchShiftAudioProcessor_nativeReset(JNIEnv *, jclass, jlong handle) {
    Shifter *shifter = fromHandle(handle);
    if (shifter) shifter->engine->reset();
}

/** Procesa un bloque entrelazado de block × channels muestras float. */
JNIEXPORT jboolean JNICALL
Java_app_onda_music_PitchShiftAudioProcessor_nativeShift(JNIEnv *env, jclass, jlong handle,
                                                        jfloatArray input, jfloatArray output) {
    Shifter *shifter = fromHandle(handle);
    if (!shifter) return JNI_FALSE;
    const int channels = shifter->channels, block = shifter->block;
    const jsize needed = static_cast<jsize>(block * channels);
    if (env->GetArrayLength(input) < needed || env->GetArrayLength(output) < needed) return JNI_FALSE;

    auto *in = static_cast<jfloat *>(env->GetPrimitiveArrayCritical(input, nullptr));
    if (!in) return JNI_FALSE;
    for (int frame = 0; frame < block; ++frame) {
        for (int c = 0; c < channels; ++c) shifter->in[c][frame] = in[frame * channels + c];
    }
    env->ReleasePrimitiveArrayCritical(input, in, JNI_ABORT);

    shifter->engine->shift(shifter->inPtr.data(), shifter->outPtr.data());

    auto *out = static_cast<jfloat *>(env->GetPrimitiveArrayCritical(output, nullptr));
    if (!out) return JNI_FALSE;
    for (int frame = 0; frame < block; ++frame) {
        for (int c = 0; c < channels; ++c) out[frame * channels + c] = shifter->out[c][frame];
    }
    env->ReleasePrimitiveArrayCritical(output, out, 0);
    return JNI_TRUE;
}

JNIEXPORT void JNICALL
Java_app_onda_music_PitchShiftAudioProcessor_nativeDestroy(JNIEnv *, jclass, jlong handle) {
    delete fromHandle(handle);
}

}  // extern "C"
