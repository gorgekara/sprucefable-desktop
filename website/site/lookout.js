// Page controls stay separate from the simulated Mac workspace.
(() => {
  const frame = document.getElementById("workspace");
  const expand = frame.querySelector(".expand");
  if (document.fullscreenEnabled && frame.requestFullscreen) {
    expand.hidden = false;
    expand.addEventListener("click", async () => {
      try {
        if (document.fullscreenElement === frame)
          await document.exitFullscreen();
        else await frame.requestFullscreen();
      } catch {
        // Some embedded browsers report support but deny full screen.
        expand.hidden = true;
      }
    });
    document.addEventListener("fullscreenchange", () => {
      const open = document.fullscreenElement === frame;
      expand.setAttribute("aria-pressed", String(open));
      expand.title = open ? "Exit full screen" : "Expand demo";
    });
  }

  // A quiet breeze and pairs of birdsong notes, generated only on request.
  const sound = document.querySelector(".sound");
  if (!window.AudioContext) return;
  sound.hidden = false;
  let audio, timer;
  function birds() {
    const pitch = 1650 + Math.random() * 640;
    for (const delay of [0, 0.19]) {
      const start = audio.currentTime + delay;
      const chirp = audio.createOscillator();
      const volume = audio.createGain();
      chirp.frequency.setValueAtTime(pitch, start);
      chirp.frequency.exponentialRampToValueAtTime(pitch * 1.37, start + 0.055);
      chirp.frequency.exponentialRampToValueAtTime(pitch * 0.9, start + 0.15);
      volume.gain.setValueAtTime(0, start);
      volume.gain.linearRampToValueAtTime(0.012, start + 0.04);
      volume.gain.linearRampToValueAtTime(0, start + 0.15);
      chirp.connect(volume).connect(audio.destination);
      chirp.start(start);
      chirp.stop(start + 0.16);
    }
    timer = setTimeout(birds, 3800 + Math.random() * 6000);
  }
  function breeze() {
    const source = audio.createBufferSource();
    const filter = audio.createBiquadFilter();
    const wave = audio.createOscillator();
    const depth = audio.createGain();
    source.buffer = audio.createBuffer(
      1,
      audio.sampleRate * 6,
      audio.sampleRate,
    );
    const samples = source.buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++)
      samples[i] = (Math.random() - 0.5) * 0.24;
    source.loop = true;
    filter.type = "lowpass";
    filter.frequency.value = 680;
    wave.frequency.value = 0.14;
    depth.gain.value = 330;
    wave.connect(depth).connect(filter.frequency);
    source.connect(filter).connect(audio.destination);
    wave.start();
    source.start();
  }
  function stop() {
    clearTimeout(timer);
    audio?.close();
    audio = null;
    sound.setAttribute("aria-pressed", "false");
    sound.title = "Turn on forest sounds";
  }
  sound.addEventListener("click", () => {
    if (audio) return stop();
    audio = new AudioContext();
    breeze();
    birds();
    sound.setAttribute("aria-pressed", "true");
    sound.title = "Turn off forest sounds";
  });
  window.addEventListener("pagehide", stop);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && audio) stop();
  });
})();
