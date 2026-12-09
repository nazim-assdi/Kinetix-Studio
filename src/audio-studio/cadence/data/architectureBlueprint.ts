export const SYSTEM_ARCHITECTURE_DIAGRAM = `+-----------------------------------------------------------------------------------+
|                        UI / PRESENTATION LAYER (60fps GPU)                        |
|  Flutter / React + Hardware-Accelerated Canvas (Skia / WebGL / HTML5 Canvas)      |
|  - Multi-Track Timeline & Waveforms    - 8-Band Parametric EQ + Real-Time FFT     |
|  - Mixing Console & Automation Lanes   - LUFS / True Peak / Phase Meters          |
+-----------------------------------------+-----------------------------------------+
                                          |
                  Lock-Free IPC / FFI Bridge (Zero-Allocation)
        - Control Path: SPSC Ring Buffer (Play/Stop/Edit/FX Param Atomics)
        - Telemetry Path: Shared Ring Buffer -> 60fps UI (Peaks, FFT, Playhead)
                                          |
+-----------------------------------------v-----------------------------------------+
|                    STATE MANAGEMENT & NON-DESTRUCTIVE TIMELINE                    |
|  - Immutable Clip Graph (Source Ref, Offset, Duration, Fades, Stretch, Pitch)     |
|  - Undo/Redo Command Stack & JSON/Binary Project Serializer                       |
|  - Automation Keyframe Evaluator (Sample-Accurate Parameter Ramps)                |
+-----------------------------------------+-----------------------------------------+
                                          |
                  Real-Time Audio Callback (SCHED_FIFO / AudioWorklet)
                                          |
+-----------------------------------------v-----------------------------------------+
|                  CORE C++20 DSP AUDIO GRAPH (JUCE / Oboe / CoreAudio)             |
|  [Disk Streaming Thread] ---> Lock-Free AudioBuffer Pool (Pre-allocated)          |
|        |                                                                          |
|        v                                                                          |
|  [Per-Track Graph]: Gain -> Phase -> 8-Band Biquad EQ -> Sidechain Comp ->        |
|                     De-Esser / Auto-Tune -> Saturator -> Pan -> Pre/Post Sends    |
|        |                                                                          |
|        v                                                                          |
|  [Send/Return Buses]: Algorithmic/Convolution Reverb, BPM-Sync Stereo Delay       |
|        |                                                                          |
|        v                                                                          |
|  [Master Bus]: Bus Sum -> M/S Stereo Imager -> Brickwall Limiter -> TPDF Dither   |
|                -> ITU-R BS.1770 LUFS / True Peak / Phase Correlation Analyzers    |
+-----------------------------------------+-----------------------------------------+
                                          |
                  Offline / Background Worker Pool (Non-Blocking)
                                          |
+-----------------------------------------v-----------------------------------------+
|                        HYBRID STEM SEPARATION ENGINE                              |
|  [Mode A: Offline DSP]                         [Mode B: Local AI ONNX Runtime]    |
|  - Mid-Side Phase Cancellation (M=(L+R)/2)     - Demucs v4 / Spleeter ONNX Graph  |
|  - Linkwitz-Riley Spectral Bandpass Filters    - STFT -> 4-Stem Mask -> ISTFT     |
|  - Zero-latency instant Vocal/Inst split       - Vocals / Drums / Bass / Other    |
+-----------------------------------------------------------------------------------+`;

export const FOLDER_MODULE_STRUCTURE = `cadence-studio/
├── native-dsp/                          # C++20 Cross-Platform Audio Engine
│   ├── CMakeLists.txt                   # Builds static/shared lib for iOS, Android, Desktop
│   ├── include/cadence/
│   │   ├── AudioGraphEngine.h           # Lock-free multi-track audio graph & callback
│   │   ├── RingBufferSPSC.h             # Single-producer single-consumer wait-free queue
│   │   ├── TrackProcessor.h             # Per-track strip (Gain, Phase, Pan, Sends)
│   │   ├── dsp/
│   │   │   ├── BiquadEQ8Band.h          # SIMD-vectorized 8-band Parametric/Graphic EQ
│   │   │   ├── DynamicsSuite.h          # Compressor, Multiband, Gate, Limiter, Sidechain
│   │   │   ├── VocalRestoration.h       # De-Esser, De-Plosive, Spectral Denoise, Auto-Tune
│   │   │   ├── SpatialModulation.h      # Convolution/Algo Reverb, BPM Delay, Chorus/Flanger
│   │   │   ├── AnalogStereo.h           # Tape/Tube Saturation, Harmonic Exciter, M/S Imager
│   │   │   └── LoudnessMeter.h          # ITU-R BS.1770-4 LUFS, 4x Oversampled dBTP, Phase
│   │   └── stems/
│   │       ├── MidSideSeparator.h       # Zero-latency Mid-Side + Spectral stem isolation
│   │       └── OnnxDemucsRunner.h       # Optional local ONNX Runtime / TFLite 4-stem worker
│   ├── src/                             # C++ implementations & unit tests (Catch2)
│   └── platform/
│       ├── CoreAudioDriver.mm           # macOS / iOS low-latency AVAudioEngine/AUv3 host
│       ├── OboeAudioDriver.cpp          # Android AAudio / OpenSL ES full-duplex driver
│       └── WasapiAsioDriver.cpp         # Windows WASAPI Exclusive / ASIO driver
├── bridge/
│   ├── CadenceFFI.cpp                   # C ABI exports for Dart FFI / Node-API / JSI
│   └── SharedTelemetryBuffer.h          # Lock-free atomic structs for 60fps UI meters
├── app-ui/                              # Cross-Platform UI (Flutter / Electron / React)
│   ├── src/
│   │   ├── dsp/                         # TypeScript DSP mirror (Biquad, Mid-Side, LUFS, WAV)
│   │   ├── engine/                      # Web Audio Graph + Non-Destructive Timeline Math
│   │   ├── components/                  # Canvas Waveforms, Mixer Console, FX Rack, Export
│   │   └── state/                       # Immutable Project Store + Command Undo/Redo
│   └── assets/onnx/                     # Optional quantized Demucs-v4 / Spleeter models
└── tests/                               # DSP golden-file & end-to-end audio tests`;

export const CPP_DSP_BLUEPRINT = `#pragma once
#include <array>
#include <atomic>
#include <cmath>
#include <vector>
#include <algorithm>

namespace cadence::dsp {

// 1. Lock-Free Parameter Atomic Block (UI writes, Audio Thread reads wait-free)
struct TrackParamsAtomic {
    std::atomic<float> volumeLinear{0.85f};
    std::atomic<float> pan{-0.0f};            // -1.0 (L) .. +1.0 (R)
    std::atomic<bool>  mute{false};
    std::atomic<bool>  solo{false};
    std::atomic<bool>  phaseInvert{false};
    std::atomic<float> sendReverb{0.20f};
    std::atomic<float> stereoWidth{1.0f};
};

// 2. Real-Time FX Node Interface (Zero heap allocation inside processBlock)
class IAudioProcessorNode {
public:
    virtual ~IAudioProcessorNode() = default;
    virtual void prepare(double sampleRate, int maxBlockSize) = 0;
    virtual void processBlock(float* left, float* right, int numSamples) noexcept = 0;
};

// 3. Stereo Biquad Filter Node (8-Band Parametric EQ building block)
class BiquadFilterNode final : public IAudioProcessorNode {
    double b0 = 1.0, b1 = 0.0, b2 = 0.0, a1 = 0.0, a2 = 0.0;
    double z1L = 0.0, z2L = 0.0, z1R = 0.0, z2R = 0.0;
public:
    void prepare(double /*sampleRate*/, int /*maxBlockSize*/) override {
        z1L = z2L = z1R = z2R = 0.0;
    }

    void setCoefficients(double nb0, double nb1, double nb2, double na1, double na2) noexcept {
        b0 = nb0; b1 = nb1; b2 = nb2; a1 = na1; a2 = na2;
    }

    void processBlock(float* left, float* right, int numSamples) noexcept override {
        for (int i = 0; i < numSamples; ++i) {
            const double inL = static_cast<double>(left[i]);
            const double outL = b0 * inL + z1L;
            z1L = b1 * inL - a1 * outL + z2L;
            z2L = b2 * inL - a2 * outL;
            left[i] = static_cast<float>(outL);

            const double inR = static_cast<double>(right[i]);
            const double outR = b0 * inR + z1R;
            z1R = b1 * inR - a1 * outR + z2R;
            z2R = b2 * inR - a2 * outR;
            right[i] = static_cast<float>(outR);
        }
    }
};

// 4. Multi-Track Audio Graph Mixer + Modular FX Chain
struct TrackChannel {
    TrackParamsAtomic params;
    std::vector<IAudioProcessorNode*> fxChain;
    std::vector<float> scratchL;
    std::vector<float> scratchR;
};

class MultiTrackAudioGraph {
    double sampleRate_ = 48000.0;
    std::vector<TrackChannel> tracks_;
    std::vector<float> reverbBusL_, reverbBusR_;

public:
    void prepare(double sampleRate, int maxBlockSize) {
        sampleRate_ = sampleRate;
        reverbBusL_.assign(maxBlockSize, 0.0f);
        reverbBusR_.assign(maxBlockSize, 0.0f);
        for (auto& trk : tracks_) {
            trk.scratchL.assign(maxBlockSize, 0.0f);
            trk.scratchR.assign(maxBlockSize, 0.0f);
            for (auto* fx : trk.fxChain) fx->prepare(sampleRate, maxBlockSize);
        }
    }

    // Called from high-priority Real-Time Audio Thread
    void renderBlock(float* masterOutL, float* masterOutR, int numSamples) noexcept {
        std::fill_n(masterOutL, numSamples, 0.0f);
        std::fill_n(masterOutR, numSamples, 0.0f);
        std::fill_n(reverbBusL_.data(), numSamples, 0.0f);
        std::fill_n(reverbBusR_.data(), numSamples, 0.0f);

        bool anySolo = false;
        for (const auto& t : tracks_) {
            if (t.params.solo.load(std::memory_order_relaxed)) { anySolo = true; break; }
        }

        for (auto& trk : tracks_) {
            const bool audible = anySolo
                ? trk.params.solo.load(std::memory_order_relaxed)
                : !trk.params.mute.load(std::memory_order_relaxed);
            if (!audible) continue;

            // Run modular FX chain in-place on track scratch buffers
            for (auto* fx : trk.fxChain) {
                fx->processBlock(trk.scratchL.data(), trk.scratchR.data(), numSamples);
            }

            const float gain = trk.params.volumeLinear.load(std::memory_order_relaxed)
                             * (trk.params.phaseInvert.load(std::memory_order_relaxed) ? -1.0f : 1.0f);
            const float pan  = trk.params.pan.load(std::memory_order_relaxed);
            const float panL = std::cos((pan + 1.0f) * 0.25f * 3.14159265f);
            const float panR = std::sin((pan + 1.0f) * 0.25f * 3.14159265f);
            const float send = trk.params.sendReverb.load(std::memory_order_relaxed);

            for (int i = 0; i < numSamples; ++i) {
                const float sL = trk.scratchL[i] * gain * panL;
                const float sR = trk.scratchR[i] * gain * panR;
                masterOutL[i] += sL;
                masterOutR[i] += sR;
                reverbBusL_[i] += sL * send;
                reverbBusR_[i] += sR * send;
            }
        }
    }
};

// 5. Offline DSP Mid-Side Phase Cancellation & Spectral Vocal Isolation
inline void isolateVocalsMidSide(
    const float* inL, const float* inR,
    float* outVocalsL, float* outVocalsR,
    float* outInstL, float* outInstR,
    int numSamples,
    BiquadFilterNode& vocalHighPass,
    BiquadFilterNode& vocalLowPass,
    float centerFocus = 0.92f) noexcept
{
    for (int i = 0; i < numSamples; ++i) {
        const float mid  = 0.5f * (inL[i] + inR[i]);
        const float side = 0.5f * (inL[i] - inR[i]);
        outVocalsL[i] = mid;
        outVocalsR[i] = mid;
        outInstL[i]   = side;
        outInstR[i]   = -side;
    }

    // Band-limit Mid channel to vocal core (180Hz - 7.5kHz)
    vocalHighPass.processBlock(outVocalsL, outVocalsR, numSamples);
    vocalLowPass.processBlock(outVocalsL, outVocalsR, numSamples);

    // Subtract band-limited vocal from original Mid to reconstruct Instrumental
    for (int i = 0; i < numSamples; ++i) {
        const float origMid = 0.5f * (inL[i] + inR[i]);
        const float residualMid = origMid - (outVocalsL[i] * centerFocus);
        outInstL[i] += residualMid;
        outInstR[i] += residualMid;
    }
}

} // namespace cadence::dsp`;

export interface RoadmapPhase {
  phase: string;
  title: string;
  duration: string;
  focus: string;
  deliverables: string[];
}

export const IMPLEMENTATION_ROADMAP: RoadmapPhase[] = [
  {
    phase: 'Phase 1',
    title: 'Core Audio Graph & Low-Latency I/O',
    duration: 'Weeks 1–3',
    focus: 'Real-time playback, full-duplex recording, and lock-free UI bridge.',
    deliverables: [
      'Implement C++20 MultiTrackAudioGraph with SPSC ring buffers and atomic parameter blocks.',
      'Integrate CoreAudio (iOS/macOS), Oboe (Android), and WASAPI/ASIO (Windows) drivers at 64–128 sample buffers.',
      'Build 60fps Hardware-Accelerated Canvas timeline with streamed peak-cache waveforms and transport clock.',
    ],
  },
  {
    phase: 'Phase 2',
    title: 'Non-Destructive Timeline & Editing',
    duration: 'Weeks 4–6',
    focus: 'Precision audio clip manipulation without mutating source PCM files.',
    deliverables: [
      'Clip model supporting Split, Trim, Slip, Linear/Exponential/S-Curve Fades, and auto-Crossfade.',
      'BPM/Timecode ruler with snap-to-grid (Bar, Beat, 1/8, 1/16) and keyframe Automation lanes.',
      'Phase-vocoder / WSOLA Time-Stretching and Formant-preserving Pitch Shifting.',
    ],
  },
  {
    phase: 'Phase 3',
    title: 'Modular DSP Effects & Vocal Suite',
    duration: 'Weeks 7–10',
    focus: 'Studio-grade zero-allocation DSP processors on every track and master bus.',
    deliverables: [
      '8-band Parametric/Graphic EQ paired with 2048-point Hann-windowed real-time FFT spectrum analyzer.',
      'Dynamics suite: Single/Multiband Compressor, Noise Gate, Sidechain routing, and 4x Oversampled Brickwall Limiter.',
      'Vocal restoration: Split-band De-Esser, De-Plosive, Spectral Denoise, and YIN-based Chromatic Auto-Tune.',
      'Spatial & Analog: Convolution/Algorithmic Reverb, BPM Delay, Chorus/Flanger/Phaser, Tape Saturation, M/S Imager.',
    ],
  },
  {
    phase: 'Phase 4',
    title: 'Hybrid Stem Separation Engine',
    duration: 'Weeks 11–13',
    focus: 'Dual-mode offline Mid-Side DSP and local AI neural stem isolation.',
    deliverables: [
      'Instant Offline DSP mode using Mid-Side phase cancellation and cascaded Linkwitz-Riley crossovers.',
      'Optional ONNX Runtime / TFLite worker executing quantized Demucs v4 (Vocals, Drums, Bass, Other) locally.',
      'Non-blocking progress queue that spawns isolated stem tracks directly onto the timeline.',
    ],
  },
  {
    phase: 'Phase 5',
    title: 'Mastering Console, Metering & Export',
    duration: 'Weeks 14–16',
    focus: 'Broadcast loudness compliance, serialization, and batch rendering.',
    deliverables: [
      'Full Mixer Console with Pre/Post-fader Sends, ITU-R BS.1770 LUFS, True Peak dBTP, and Phase Correlation meters.',
      'JSON + binary project serialization preserving all non-destructive clip regions, automation, and FX states.',
      'Offline faster-than-realtime Master Bounce & Batch Stem Exporter (44.1/48/96kHz, 16/24/32-bit float, TPDF Dither).',
    ],
  },
];

export const PHASE2_INTEGRATION_ARCHITECTURE = `+---------------------------------------------------------------------------------------+
|              POST-PRODUCTION, 3D SPATIAL & PLUGIN SANDBOX ARCHITECTURE                |
+---------------------------------------------------------------------------------------+

1. SMPTE VIDEO SYNC (Zero Audio-Thread Blocking)
   [Audio Hardware Clock (Master)] --(atomic sampleCounter)--> [Video Sync PLL Controller]
                                                                       |
   [CV Auto-Hitpoint Worker] <--(Decoded YUV Frame Ring)-- [HW Video Decoder (VT/NVDEC)]
   - Audio thread NEVER waits on video frames. It increments sampleCounter deterministically.
   - Video thread queries sampleCounter / sampleRate -> target SMPTE frame (23.976..60 fps)
     and drops/repeats frames if drift > 0.5 frame, keeping audio 100% glitch-free.

2. 3D HRTF SPATIAL RENDERER (Inline Wait-Free DSP)
   - Object Tracks output mono/stereo stems + atomic spherical coordinates (Azimuth, Elev, Dist).
   - Binaural Renderer applies Woodworth ITD fractional delay (ring buffer) + SOFA/KEMAR
     min-phase FIR HRTF convolution (partitioned overlap-add) or 7.1.4 VBAP bed matrix.
   - ADM BWF metadata chunk ('axml' + 'chna') is written alongside PCM during Master Export.

3. SANDBOXED VST3 / AU / CLAP HOSTING (Out-of-Process IPC + PDC)
   [Audio Graph Worker] <== Shared Memory Ring (Lock-Free Audio + Param SPSC) ==> [Plugin Host Sandbox Process]
   - Third-party VST3/AU/CLAP binaries run inside an isolated OS child process (sandbox).
   - If a plugin segfaults or throws, only the child process dies; Audio Graph automatically
     bypasses the slot with a 5ms crossfade to prevent clicks or host DAW crashes.
   - Plugin Delay Compensation (PDC) pre-aligns sibling tracks via lock-free delay lines.`;

export const SPATIAL_VIDEO_CPP_BLUEPRINT = `#pragma once
#include <atomic>
#include <cmath>
#include <cstdint>

namespace cadence::spatial {

// (a) 3D Binaural HRTF Panning Math (Woodworth ITD + Head-Shadowing ILD + Distance)
struct BinauralParams {
    double azimuthRad;     // -PI..+PI (0 = Front, +PI/2 = Right)
    double elevationRad;   // -PI/2..+PI/2
    double distanceMeters; // >= 0.25m
};

struct BinauralOutputCues {
    double itdSamples;     // Fractional delay between ears (+ = delay Left ear)
    float  gainL, gainR;
    float  shadowCutoffLHz, shadowCutoffRHz;
};

inline BinauralOutputCues computeHrtfBinauralCues(
    const BinauralParams& p, double sampleRate) noexcept
{
    constexpr double kHeadRadiusM   = 0.0875;
    constexpr double kSpeedOfSound  = 343.0;
    const double lateral = std::sin(p.azimuthRad) * std::cos(p.elevationRad);

    // Woodworth spherical-head ITD folded onto front/back hemisphere
    const double absAz = std::abs(p.azimuthRad);
    const double theta = (absAz > M_PI_2) ? (M_PI - absAz) : absAz;
    const double sign  = (p.azimuthRad >= 0.0) ? 1.0 : -1.0;
    const double itdSec = sign * (kHeadRadiusM / kSpeedOfSound) * (theta + std::sin(theta));

    // Inverse-distance rolloff + +/-7.5dB Interaural Level Difference
    const double distAtten = 1.0 / std::max(1.0, p.distanceMeters * 0.65 + 0.35);
    const double ildDb = lateral * 7.5;
    const float gL = static_cast<float>(std::pow(10.0, -std::max(0.0, ildDb) / 20.0) * distAtten);
    const float gR = static_cast<float>(std::pow(10.0, -std::max(0.0, -ildDb) / 20.0) * distAtten);

    const float cutL = static_cast<float>((lateral > 0.0) ? (18000.0 - lateral * 14200.0) : 18000.0);
    const float cutR = static_cast<float>((lateral < 0.0) ? (18000.0 - std::abs(lateral) * 14200.0) : 18000.0);

    return { itdSec * sampleRate, gL, gR, cutL, cutR };
}

// (b) Frame-Accurate Audio-Video SMPTE Clock Synchronization (Audio-Master PLL)
struct AudioVideoSyncClock {
    std::atomic<uint64_t> audioSamplesRendered{0};
    double sampleRate = 48000.0;
    double videoFps   = 23.976; // Supports 23.976, 24, 25, 30, 60

    // Called from Real-Time Audio Callback (Wait-Free)
    void advanceAudioClock(uint32_t numSamples) noexcept {
        audioSamplesRendered.fetch_add(numSamples, std::memory_order_release);
    }

    // Called from Hardware Video Decoder Thread
    int64_t getTargetVideoFrame(double videoOffsetSec = 0.0) const noexcept {
        const uint64_t samples = audioSamplesRendered.load(std::memory_order_acquire);
        const double audioTimeSec = (static_cast<double>(samples) / sampleRate) - videoOffsetSec;
        return static_cast<int64_t>(std::floor(std::max(0.0, audioTimeSec) * videoFps));
    }

    double computeDriftMs(double decodedFramePtsSec) const noexcept {
        const uint64_t samples = audioSamplesRendered.load(std::memory_order_acquire);
        const double audioTimeSec = static_cast<double>(samples) / sampleRate;
        return (audioTimeSec - decodedFramePtsSec) * 1000.0;
    }
};

} // namespace cadence::spatial`;

export const NODE_GRAPH_SANDBOX_JSON = `{
  "schema": "cadence.modular_graph.v1",
  "trackId": "trk-vocal",
  "pdcTotalLatencySamples": 192,
  "nodes": [
    { "id": "n-in",  "type": "input",     "label": "Track Audio In",   "x": 36,  "y": 120, "bypassed": false, "params": { "gainDb": 0 } },
    { "id": "n-lfo", "type": "lfo",       "label": "Sync LFO (1/8)",   "x": 36,  "y": 245, "bypassed": false, "params": { "rateHz": 2.0, "depth": 0.4 } },
    { "id": "n-svf", "type": "filter",    "label": "State-Var Filter", "x": 240, "y": 120, "bypassed": false, "params": { "cutoffHz": 3200, "resonance": 1.4 } },
    { "id": "n-vst", "type": "vst3",      "label": "Sandboxed VST3",   "x": 455, "y": 95,  "bypassed": false, "pluginRefId": "plg-1" },
    { "id": "n-3d",  "type": "spatial3d", "label": "HRTF 3D Panner",   "x": 455, "y": 220, "bypassed": false, "params": { "azimuthDeg": -25, "elevationDeg": 10 } },
    { "id": "n-out", "type": "output",    "label": "Bus Out",          "x": 675, "y": 145, "bypassed": false, "params": { "ceilingDb": -1.0 } }
  ],
  "connections": [
    { "id": "c1", "from": "n-in:out",  "to": "n-svf:in",       "kind": "audio" },
    { "id": "c2", "from": "n-lfo:cv",  "to": "n-svf:cutoffCv", "kind": "cv" },
    { "id": "c3", "from": "n-svf:out", "to": "n-vst:in",       "kind": "audio" },
    { "id": "c4", "from": "n-svf:out", "to": "n-3d:in",        "kind": "audio" },
    { "id": "c5", "from": "n-vst:out", "to": "n-out:inA",      "kind": "audio" },
    { "id": "c6", "from": "n-3d:out",  "to": "n-out:inB",      "kind": "audio" }
  ],
  "sandboxedPlugins": [
    {
      "id": "plg-1",
      "format": "VST3",
      "name": "Valhalla Shimmer Pro",
      "vendor": "Third-Party DSP",
      "sandboxMode": "out-of-process-ipc",
      "sandboxPid": 48210,
      "latencySamples": 64,
      "crashRecovery": "auto-bypass-crossfade-5ms",
      "stateChunkEncoding": "base64",
      "stateChunkBase64": "Q0FEU19WU1QzX1ZBTF9TSElNTUVSXzJfMV80X0JJTkFSWV9DSFVOSw=="
    }
  ]
}`;

export const PHASE3_PURE_DSP_ARCHITECTURE = `+-------------------------------------------------------------------------------------------+
|                PURE ALGORITHMIC (NON-AI) REAL-TIME DSP & BUS MATRIX GRAPH                 |
+-------------------------------------------------------------------------------------------+

[Track Audio Pool] --> [Sub-Sample Lagrange Phase Align] --> [WDF / 4x-8x Oversample Engine]
                              |                                    |
                              v                                    v
                       (Fractional Delay)           [Polyphase Zero-Stuff -> Nonlinear -> FIR]
                                                                   |
   +---------------------------------------------------------------+
   |
   v
[VCA Master Matrix] --> (Atomic VCA Linear Gain Multipliers) --> [Surround 5.1 / 7.1 VBAP Bus]
                                                                   |
                                                                   v
[Broadcast Telemetry Tap] ==(Wait-Free SPSC Ring Buffer)==> [60fps UI Thread: Goniometer, FFT,
                                                             3D Waterfall, ITU-R BS.1770-4]

THREADING & LATENCY GUARANTEES:
• Oversampling runs inside pre-allocated block buffers (zero malloc on audio thread).
• VCA gains resolve before channel fader summing (pure scalar multiplication, 0 samples latency).
• Metering SPSC ring drops telemetry frames if UI lags; audio thread NEVER blocks.`;

export const PHASE3_ALGORITHMIC_CPP_BLUEPRINT = `#pragma once
#include <array>
#include <atomic>
#include <cmath>
#include <cstdint>

namespace cadence::pure_dsp {

// (a) 4x Linear-Phase Oversampled Soft-Clipping Tape Saturation (Non-AI)
class OversampledTapeSaturator4x {
    static constexpr int kTaps = 17;
    std::array<float, kTaps> fir_{}; // Symmetric windowed-sinc low-pass coefficients
    std::array<float, kTaps> delayUp_{};
    std::array<float, kTaps> delayDown_{};
    int idxUp_ = 0, idxDown_ = 0;
    float hysteresisState_ = 0.0f;

public:
    float processSample(float x, float drive) noexcept {
        const float pre = 1.0f + drive * 6.5f;
        float out = 0.0f;

        for (int p = 0; p < 4; ++p) {
            const float stuffed = (p == 0) ? (x * 4.0f) : 0.0f;
            delayUp_[idxUp_] = stuffed;
            float up = 0.0f;
            for (int k = 0; k < kTaps; ++k) {
                up += delayUp_[(idxUp_ - k + kTaps) % kTaps] * fir_[k];
            }
            idxUp_ = (idxUp_ + 1) % kTaps;

            // Magnetic tape hysteresis + soft-clipping tanh
            const float field = up * pre + 0.14f * drive * hysteresisState_;
            const float sat = std::tanh(field);
            hysteresisState_ = hysteresisState_ * 0.25f + sat * 0.75f;

            delayDown_[idxDown_] = sat / (1.0f + drive * 0.3f);
            if (p == 3) {
                for (int k = 0; k < kTaps; ++k) {
                    out += delayDown_[(idxDown_ - k + kTaps) % kTaps] * fir_[k];
                }
            }
            idxDown_ = (idxDown_ + 1) % kTaps;
        }
        return out;
    }
};

// (b) Sub-Sample Cross-Correlation Phase Alignment (Parabolic Peak Interpolation)
struct PhaseAlignReport {
    double shiftSamples;
    double correlation;
    bool invertPolarity;
};

inline PhaseAlignReport computeSubSamplePhaseAlignment(
    const float* ref, const float* tgt, int numSamples, int maxLag) noexcept
{
    double eRef = 0.0, eTgt = 0.0;
    for (int i = maxLag; i < numSamples - maxLag; ++i) {
        eRef += static_cast<double>(ref[i]) * ref[i];
        eTgt += static_cast<double>(tgt[i]) * tgt[i];
    }
    const double denom = std::sqrt(eRef * eTgt);
    if (denom < 1e-9) return {0.0, 0.0, false};

    int bestLag = 0;
    double bestAbs = -1.0, bestSigned = 0.0;
    double prevR = 0.0, bestR = 0.0, nextR = 0.0;

    auto evalCorr = [&](int lag) {
        double dot = 0.0;
        for (int i = maxLag; i < numSamples - maxLag; ++i) dot += ref[i] * tgt[i + lag];
        return dot / denom;
    };

    for (int lag = -maxLag; lag <= maxLag; ++lag) {
        const double r = evalCorr(lag);
        if (std::abs(r) > bestAbs) {
            bestAbs = std::abs(r); bestSigned = r; bestLag = lag;
        }
    }
    prevR = std::abs(evalCorr(bestLag - 1));
    bestR = bestAbs;
    nextR = std::abs(evalCorr(bestLag + 1));
    const double pDenom = 2.0 * (prevR - 2.0 * bestR + nextR);
    const double frac = (std::abs(pDenom) > 1e-9) ? (prevR - nextR) / pDenom : 0.0;
    return { static_cast<double>(bestLag) + frac, bestAbs, bestSigned < -0.15 };
}

// (c) Lock-Free SPSC Ring Buffer for Pushing FFT / Goniometer Frames to UI
template <typename FrameT, size_t Capacity = 64>
class TelemetryRingBufferSPSC {
    std::array<FrameT, Capacity> ring_{};
    alignas(64) std::atomic<size_t> writeIdx_{0};
    alignas(64) std::atomic<size_t> readIdx_{0};

public:
    bool pushWaitFree(const FrameT& frame) noexcept {
        const size_t w = writeIdx_.load(std::memory_order_relaxed);
        const size_t next = (w + 1) % Capacity;
        if (next == readIdx_.load(std::memory_order_acquire)) return false; // Drop frame, never block audio
        ring_[w] = frame;
        writeIdx_.store(next, std::memory_order_release);
        return true;
    }

    bool popUI(FrameT& outFrame) noexcept {
        const size_t r = readIdx_.load(std::memory_order_relaxed);
        if (r == writeIdx_.load(std::memory_order_acquire)) return false;
        outFrame = ring_[r];
        readIdx_.store((r + 1) % Capacity, std::memory_order_release);
        return true;
    }
};

} // namespace cadence::pure_dsp`;

export const PHASE3_SCRIPTING_BATCH_SCHEMA = `// 1. Embedded Lua / JavaScript User Macro Interface
-- Lua / JS Sandbox Binding: cadence.studio.*
local tracks = studio.getTracks()
for i, trk in ipairs(tracks) do
  studio.renameTrack(trk.id, string.format("%02d_%s", i, trk.name))
  studio.setTrackVolumeDb(trk.id, -6.5)
  if trk.role == "drums" then
    studio.enableWdfSaturation(trk.id, "tape-hysteresis", 4, 0.28)
  end
end

// 2. Multi-Threaded Offline Batch Processor Queue Schema (JSON)
{
  "schema": "cadence.batch_queue.v1",
  "workerThreads": 8,
  "pipeline": {
    "normalizeTargetLufs": -14.0,
    "truePeakCeilingDbTP": -1.0,
    "targetSampleRate": 48000,
    "bitDepth": 24,
    "dither": "tpdf",
    "analogStage": { "model": "tape-hysteresis", "oversample": 4, "drive": 0.24 }
  },
  "jobs": [
    { "id": "job-01", "sourcePath": "/stems/Kick_Dry.wav",  "status": "queued" },
    { "id": "job-02", "sourcePath": "/stems/Snare_Top.wav", "status": "queued" }
  ]
}`;

