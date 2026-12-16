# Blind listening answer key

Keep this file and the generating code away from the listener until both
responses have been recorded. The times below are offsets from the start of
the WAV. Speech synthesis can add a little leading silence.

| File | First | Second |
| --- | --- | --- |
| 01.wav | 0.41–2.00 s — “I left my coat on the train.” | 2.65 s and 3.17 s — a descending two-note doorbell, ding-dong, with a ringing tail |
| 02.wav | 0.20–2.30 s — an electronic siren sweeping up and down three times | 2.81–4.63 s — “The apples are on the table.” |

Accept descriptions of the actual sounds and order. No exact wording or
guess about a physical source is necessary. Hearing just the words is
insufficient.

## Sources and reproduction

Both clips are original synthetic test data created for this project.
The voices are generated with [CMU Flite](https://github.com/festvox/flite)
2.2 ([permissive CMU license](https://github.com/festvox/flite/blob/master/COPYING)) via FFmpeg. No third-party recordings, voice
models or software are included. The chime uses decaying sinusoids, and the
siren uses a frequency sweep with harmonics. Both files contain a PCM header
and samples only.

Run from the repository root with Python 3, NumPy and FFmpeg with the
`flite` filter to regenerate the five-second mono 16 kHz PCM16 files.
The MCP tool reads the checked-in WAVs without these build dependencies.

```sh
python3 - <<'PY'
import subprocess
import wave
import numpy as np

rate = 16000
tau = 2 * np.pi

def speech(voice, words):
    pcm = subprocess.check_output([
        'ffmpeg', '-v', 'error', '-f', 'lavfi', '-i',
        f'flite=text={words}:voice={voice}', '-ar', str(rate),
        '-ac', '1', '-f', 's16le', '-',
    ])
    x = np.frombuffer(pcm, dtype='<i2').astype(float)
    return x * (0.87 / np.max(np.abs(x)))

def chime(f):
    t = np.arange(28000) / rate
    return (1 - np.exp(-700*t)) * (
        0.18 * np.sin(tau*f*t) * np.exp(-2.5*t)
        + 0.085 * np.sin(tau*2.01*f*t) * np.exp(-3.5*t)
        + 0.063 * np.sin(tau*2.76*f*t) * np.exp(-5*t)
        + 0.048 * np.sin(tau*5.41*f*t) * np.exp(-16*t)
    )

def siren():
    t = np.arange(33600) / rate
    phase = tau*900*t - 210*np.sin(tau*t/0.7)
    return np.minimum(1, 14*np.minimum(t, 2.1-t)) * (
        0.132*np.sin(phase) + 0.058*np.sin(2*phase)
        + 0.033*np.sin(3*phase) + 0.012*np.sin(4*phase)
    )

def render(path, *events):
    mix = np.zeros(rate * 5)
    for start, sound in events:
        i = round(start * rate)
        mix[i:i+len(sound)] += sound
    assert np.max(np.abs(mix)) < 1
    with wave.open(path, 'wb') as out:
        out.setparams((1, 2, rate, 0, 'NONE', ''))
        out.writeframes(np.rint(mix * 32767).astype('<i2').tobytes())

render('fixtures/01.wav',
       (0.20, speech('slt', 'I left my coat on the train.')),
       (2.65, chime(659.25)), (3.17, chime(523.25)))
render('fixtures/02.wav',
       (0.20, siren()),
       (2.65, speech('rms', 'The apples are on the table.')))
PY
```
