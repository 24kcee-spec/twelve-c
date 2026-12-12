import math
import random
import struct
import wave

SR = 48000
BPM = 90.0
BEAT = 60.0 / BPM          # 0.6666667s
BAR = BEAT * 4.0           # 2.6666667s
LOOP_BARS = 16
DUR = BAR * LOOP_BARS      # 42.6666667s exact seamless loop
N_SAMPLES = int(round(DUR * SR))

left = [0.0] * N_SAMPLES
right = [0.0] * N_SAMPLES

def mtof(midi):
    return 440.0 * (2.0 ** ((midi - 69) / 12.0))

def add_note_ep(start_s, dur_s, midi, amp, pan=0.0):
    i0 = int(start_s * SR)
    n = int((dur_s + 0.35) * SR)
    freq = mtof(midi)
    gl = math.cos((pan + 1.0) * math.pi * 0.25) * amp
    gr = math.sin((pan + 1.0) * math.pi * 0.25) * amp
    w1 = 2.0 * math.pi * freq / SR
    w2 = w1 * 2.0
    w3 = w1 * 3.0
    atk_n = int(0.014 * SR)
    for k in range(n):
        idx = (i0 + k) % N_SAMPLES
        t = k / SR
        env = min(1.0, k / max(1, atk_n))
        if t > dur_s:
            env *= math.exp(-(t - dur_s) * 9.0)
        else:
            env *= math.exp(-t * 0.85)
        tine = 0.22 * math.exp(-t * 28.0) * math.sin(w3 * k)
        body = math.sin(w1 * k) + 0.24 * math.sin(w2 * k) * math.exp(-t * 2.2)
        # subtle tremolo warmth
        trem = 1.0 + 0.06 * math.sin(2.0 * math.pi * 3.2 * t)
        s = (body + tine) * env * trem
        left[idx] += s * gl
        right[idx] += s * gr

def add_bass(start_s, dur_s, midi, amp):
    i0 = int(start_s * SR)
    n = int((dur_s + 0.08) * SR)
    freq = mtof(midi)
    w1 = 2.0 * math.pi * freq / SR
    w2 = w1 * 2.0
    atk_n = int(0.018 * SR)
    for k in range(n):
        idx = (i0 + k) % N_SAMPLES
        t = k / SR
        env = min(1.0, k / max(1, atk_n))
        if t > dur_s:
            env *= math.exp(-(t - dur_s) * 26.0)
        else:
            env *= math.exp(-t * 1.1)
        s = (0.85 * math.sin(w1 * k) + 0.18 * math.sin(w2 * k)) * env * amp
        left[idx] += s
        right[idx] += s

def add_kick(start_s, amp=0.52):
    i0 = int(start_s * SR)
    n = int(0.24 * SR)
    phase = 0.0
    for k in range(n):
        idx = (i0 + k) % N_SAMPLES
        t = k / SR
        freq = 46.0 + 95.0 * math.exp(-t * 36.0)
        phase += 2.0 * math.pi * freq / SR
        env = min(1.0, k / 90.0) * math.exp(-t * 14.0)
        click = 0.14 * math.exp(-t * 180.0) * math.sin(2.0 * math.pi * 920.0 * t)
        s = math.tanh((math.sin(phase) + click) * 1.25) * env * amp
        left[idx] += s
        right[idx] += s

rng = random.Random(42)

def add_rim(start_s, amp=0.22):
    i0 = int(start_s * SR)
    n = int(0.14 * SR)
    lp = 0.0
    for k in range(n):
        idx = (i0 + k) % N_SAMPLES
        t = k / SR
        noise = rng.uniform(-1.0, 1.0)
        lp = lp * 0.72 + noise * 0.28
        wood = 0.45 * math.sin(2.0 * math.pi * 390.0 * t) * math.exp(-t * 48.0) + \
               0.25 * math.sin(2.0 * math.pi * 840.0 * t) * math.exp(-t * 62.0)
        snare_env = math.exp(-t * 34.0)
        s = (wood + lp * snare_env * 0.85) * amp
        left[idx] += s * 0.96
        right[idx] += s * 1.04

def add_hat(start_s, amp=0.075, pan=0.18):
    i0 = int(start_s * SR)
    n = int(0.055 * SR)
    gl = math.cos((pan + 1.0) * math.pi * 0.25) * amp
    gr = math.sin((pan + 1.0) * math.pi * 0.25) * amp
    prev = 0.0
    for k in range(n):
        idx = (i0 + k) % N_SAMPLES
        t = k / SR
        white = rng.uniform(-1.0, 1.0)
        hp = white - prev * 0.86
        prev = white
        env = math.exp(-t * 72.0)
        s = hp * env
        left[idx] += s * gl
        right[idx] += s * gr

# 16-bar warm neo-soul / lo-fi corporate groove (chords + bass + melody + drums)
# Chords per 2-bar phrase (or 1 bar on turnarounds)
chords = [
    # Bar 0-1: Fmaj9
    (0, 2.0, [53, 57, 60, 64, 67], 41),
    # Bar 2-3: Em7
    (2, 2.0, [52, 55, 59, 62, 67], 40),
    # Bar 4-5: Dm9
    (4, 2.0, [50, 53, 57, 60, 64], 38),
    # Bar 6: Cmaj9, Bar 7: G13sus4
    (6, 1.0, [48, 52, 55, 59, 62], 36),
    (7, 1.0, [55, 60, 62, 65, 69], 43),
    # Bar 8-9: Fmaj9
    (8, 2.0, [53, 57, 60, 64, 67], 41),
    # Bar 10-11: Am9
    (10, 2.0, [57, 60, 64, 67, 71], 45),
    # Bar 12-13: Dm9
    (12, 2.0, [50, 53, 57, 60, 64], 38),
    # Bar 14: F/G, Bar 15: Cmaj9
    (14, 1.0, [55, 60, 65, 69], 43),
    (15, 1.0, [48, 55, 59, 62, 64], 36),
]

for bar_idx, bar_len, notes, bass_midi in chords:
    t0 = bar_idx * BAR
    # Gentle strummed pad chord on beat 1
    for j, m in enumerate(notes):
        pan = -0.32 + 0.16 * j
        add_note_ep(t0 + j * 0.022, bar_len * BAR - 0.15, m, 0.11, pan=pan)
    # Soft rhythmic chord comp on second bar beat 2.5 if 2-bar hold
    if bar_len >= 2.0:
        t_comp = t0 + BAR + 1.5 * BEAT
        for j, m in enumerate(notes[1:]):
            add_note_ep(t_comp + j * 0.018, 1.8 * BEAT, m, 0.075, pan=0.25 - 0.12 * j)

    # Smooth bass line
    add_bass(t0, 1.8 * BEAT, bass_midi, 0.30)
    add_bass(t0 + 2.5 * BEAT, 1.2 * BEAT, bass_midi, 0.24)
    if bar_len >= 2.0:
        add_bass(t0 + BAR, 1.8 * BEAT, bass_midi, 0.29)
        add_bass(t0 + BAR + 2.5 * BEAT, 0.9 * BEAT, bass_midi + 7, 0.21)

# Tasteful pentatonic Rhodes bell accents (spacious, never busy)
melody = [
    (1 * BAR + 2.0 * BEAT, 1.5 * BEAT, 76, 0.095),
    (1 * BAR + 3.5 * BEAT, 0.8 * BEAT, 74, 0.08),
    (3 * BAR + 1.5 * BEAT, 1.8 * BEAT, 72, 0.095),
    (5 * BAR + 2.0 * BEAT, 1.5 * BEAT, 74, 0.09),
    (5 * BAR + 3.5 * BEAT, 0.9 * BEAT, 76, 0.085),
    (7 * BAR + 2.0 * BEAT, 1.6 * BEAT, 79, 0.09),
    (9 * BAR + 1.5 * BEAT, 1.5 * BEAT, 76, 0.095),
    (9 * BAR + 3.0 * BEAT, 1.2 * BEAT, 79, 0.09),
    (11 * BAR + 1.5 * BEAT, 1.8 * BEAT, 81, 0.095),
    (13 * BAR + 2.0 * BEAT, 1.4 * BEAT, 76, 0.09),
    (13 * BAR + 3.5 * BEAT, 0.9 * BEAT, 74, 0.085),
    (15 * BAR + 1.5 * BEAT, 2.0 * BEAT, 72, 0.095),
]
for st, du, md, am in melody:
    add_note_ep(st, du, md, am, pan=0.14)

# Soft modern groove across all 16 bars
for b in range(LOOP_BARS):
    bt = b * BAR
    add_kick(bt + 0.0 * BEAT, 0.46)
    add_kick(bt + 1.75 * BEAT, 0.30)
    add_kick(bt + 2.5 * BEAT, 0.42)
    add_rim(bt + 1.0 * BEAT, 0.19)
    add_rim(bt + 3.0 * BEAT, 0.20)
    if b % 2 == 1:
        add_rim(bt + 3.75 * BEAT, 0.08)
    for eighth in range(8):
        swing = 0.032 if (eighth % 2 == 1) else 0.0
        amp_h = 0.068 if (eighth % 2 == 0) else 0.042
        add_hat(bt + eighth * 0.5 * BEAT + swing, amp=amp_h, pan=0.20 if eighth % 2 == 0 else -0.15)

# Soft limiter + write 16-bit stereo WAV
out = bytearray(N_SAMPLES * 4)
pos = 0
for i in range(N_SAMPLES):
    l = max(-0.98, min(0.98, math.tanh(left[i] * 0.88)))
    r = max(-0.98, min(0.98, math.tanh(right[i] * 0.88)))
    struct.pack_into("<hh", out, pos, int(l * 32767), int(r * 32767))
    pos += 4

with wave.open(".playwright-cli/scenes/soundtrack_loop.wav", "wb") as wf:
    wf.setnchannels(2)
    wf.setsampwidth(2)
    wf.setframerate(SR)
    wf.writeframes(out)

print(f"Generated {DUR:.3f}s seamless soundtrack loop.")
