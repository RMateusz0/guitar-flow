document.addEventListener("DOMContentLoaded", () => {
  const notes = [...document.querySelectorAll(".note")];
  const sampleStatus = document.querySelector("#sample-status");
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  const buffers = new Map();
  const localSamples = new Map();
  const localFileMode = window.location.protocol === "file:";
  const flashTimers = new WeakMap();
  const activeVoices = new Set();
  const maxVoices = 8;
  let mediaUnlocked = false;
  let audioContext;
  let noteGain;

  if (AudioContextClass) {
    try {
      try {
        audioContext = new AudioContextClass({ latencyHint: "interactive" });
      } catch {
        audioContext = new AudioContextClass();
      }
      noteGain = audioContext.createGain();
      noteGain.gain.value = 0.9;
      noteGain.connect(audioContext.destination);
    } catch (error) {
      console.error("Could not initialize Web Audio:", error);
    }
  }

  const resumeAudio = async () => {
    if (!audioContext || !noteGain) return false;
    try {
      if (audioContext.state !== "running") await audioContext.resume();
      return audioContext.state === "running";
    } catch (error) {
      console.error("Could not enable audio:", error);
      return false;
    }
  };

  const highlightNote = (button) => {
    button.classList.add("is-playing");
    clearTimeout(flashTimers.get(button));
    flashTimers.set(button, setTimeout(() => button.classList.remove("is-playing"), 220));
  };

  const playNote = async (button, fromHover = false) => {
    const sample = Number(button.dataset.sample);
    if (localFileMode) {
      if (fromHover && !mediaUnlocked) return;
      const sound = localSamples.get(sample)?.cloneNode();
      if (!sound) return;
      sound.volume = 0.9;
      sound.play().then(() => {
        mediaUnlocked = true;
        highlightNote(button);
      }).catch(() => {
        showSampleError("Could not play the sample. Open the page through a local server.");
      });
      return;
    }
    if (!buffers.has(sample) || !audioContext || !noteGain) return;
    // Hover never attempts to unlock audio before a user gesture.
    if (fromHover && audioContext.state !== "running") return;
    if (audioContext.state !== "running" && !(await resumeAudio())) {
      showSampleError("Click the note again to enable audio.");
      return;
    }
    const now = audioContext.currentTime;
    if (activeVoices.size >= maxVoices) {
      const oldest = activeVoices.values().next().value;
      activeVoices.delete(oldest);
      oldest.gain.gain.setValueAtTime(1, now);
      oldest.gain.gain.linearRampToValueAtTime(0, now + 0.025);
      try { oldest.source.stop(now + 0.03); } catch {}
    }
    const source = audioContext.createBufferSource();
    const gain = audioContext.createGain();
    const voice = { source, gain };
    source.buffer = buffers.get(sample);
    source.connect(gain);
    gain.connect(noteGain);
    source.addEventListener("ended", () => {
      activeVoices.delete(voice);
      source.disconnect();
      gain.disconnect();
    }, { once: true });
    activeVoices.add(voice);
    source.start();
    highlightNote(button);
  };

  notes.forEach((button) => {
    let lastHover = -Infinity;
    button.addEventListener("pointerenter", (event) => {
      if (event.pointerType === "mouse" && (localFileMode ? mediaUnlocked : audioContext?.state === "running")) {
        lastHover = performance.now();
        void playNote(button, true);
      }
    });
    button.addEventListener("click", (event) => {
      // Avoid doubling a note immediately after a mouse hover.
      if (event.detail > 0 && performance.now() - lastHover < 180) return;
      void playNote(button);
    });
  });

  const showSampleError = (message) => {
    sampleStatus.textContent = message;
    sampleStatus.classList.remove("sr-only");
    sampleStatus.classList.add("audio-error");
  };

  const loadSamples = async () => {
    if (localFileMode) {
      notes.forEach((button) => {
        const sample = Number(button.dataset.sample);
        const audio = new Audio(`./samples/${sample}.wav`);
        audio.preload = "auto";
        localSamples.set(sample, audio);
      });
      sampleStatus.textContent = "Local file mode · click a note to play it";
      sampleStatus.classList.add("sr-only");
      return;
    }
    if (!audioContext || !noteGain) {
      showSampleError("This browser does not support Web Audio.");
      notes.forEach((button) => { button.disabled = true; });
      return;
    }
    notes.forEach((button) => { button.disabled = true; });
    sampleStatus.classList.remove("sr-only");
    let next = 0;
    const loadNext = async () => {
      while (next < notes.length) {
        const button = notes[next++];
        const sample = Number(button.dataset.sample);
        try {
          const response = await fetch(`./samples/${sample}.wav`);
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const data = await response.arrayBuffer();
          buffers.set(sample, await audioContext.decodeAudioData(data));
          button.disabled = false;
        } catch (error) {
          console.error(`Could not load sample ${sample}:`, error);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, notes.length) }, loadNext));
    if (buffers.size === notes.length) {
      sampleStatus.textContent = "Notes ready";
      sampleStatus.classList.add("sr-only");
    }
    else showSampleError(`Loaded ${buffers.size} of ${notes.length} notes. Check the server connection and refresh the page.`);
  };
  void loadSamples();

  const backingTrack = new Audio("./samples/backing.mp3");
  backingTrack.preload = "metadata";
  backingTrack.volume = 0.4;
  const playButton = document.querySelector(".play-backing-track-button");
  const pauseButton = document.querySelector(".pause-backing-track-button");
  const restartButton = document.querySelector(".reload-backing-track-button");
  const seek = document.querySelector("#seek");
  const volume = document.querySelector("#volume");
  const playerStatus = document.querySelector("#player-status");
  const elapsed = document.querySelector("#elapsed");
  const duration = document.querySelector("#duration");
  let seeking = false;

  const showPlayerError = (message) => {
    playerStatus.textContent = message;
    playerStatus.classList.remove("sr-only");
    playerStatus.classList.add("audio-error");
  };

  const formatTime = (seconds) => {
    if (!Number.isFinite(seconds)) return "—:—";
    const minutes = Math.floor(seconds / 60);
    return `${minutes}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
  };

  const updatePosition = () => {
    elapsed.textContent = formatTime(backingTrack.currentTime);
    duration.textContent = formatTime(backingTrack.duration);
    if (Number.isFinite(backingTrack.duration) && backingTrack.duration > 0) {
      seek.max = String(backingTrack.duration);
      seek.disabled = false;
      if (!seeking) seek.value = String(backingTrack.currentTime);
      seek.setAttribute("aria-valuetext", `${formatTime(backingTrack.currentTime)} of ${formatTime(backingTrack.duration)}`);
    }
  };

  const updatePlayback = () => {
    playerStatus.classList.add("sr-only");
    playerStatus.classList.remove("audio-error");
    const playing = !backingTrack.paused && !backingTrack.ended;
    playButton.disabled = playing;
    pauseButton.disabled = !playing;
    playButton.querySelector("span").textContent = playing
      ? "Playing"
      : backingTrack.currentTime > 0 && !backingTrack.ended ? "Resume" : "Play";
    playerStatus.textContent = playing
      ? "Backing track is playing"
      : backingTrack.ended ? "Playback finished"
        : backingTrack.currentTime > 0 ? "Backing track paused" : "Ready to play";
  };

  const playBackingTrack = () => {
    // Call play directly in the click handler to respect browser autoplay rules.
    const promise = backingTrack.play();
    if (promise) promise.catch((error) => {
      if (error.name === "AbortError") return;
      console.error("Could not play the backing track:", error);
      updatePlayback();
      showPlayerError("Could not play the backing track. Please try again.");
    });
    mediaUnlocked = true;
    if (!localFileMode) void resumeAudio();
  };

  playButton.addEventListener("click", playBackingTrack);
  pauseButton.addEventListener("click", () => backingTrack.pause());
  restartButton.addEventListener("click", () => {
    backingTrack.pause();
    backingTrack.currentTime = 0;
    updatePosition();
    playBackingTrack();
  });
  backingTrack.addEventListener("loadedmetadata", updatePosition);
  backingTrack.addEventListener("timeupdate", updatePosition);
  backingTrack.addEventListener("play", updatePlayback);
  backingTrack.addEventListener("pause", updatePlayback);
  backingTrack.addEventListener("ended", updatePlayback);
  backingTrack.addEventListener("error", () => {
    showPlayerError("Could not load the backing track file.");
  });
  seek.addEventListener("input", () => {
    seeking = true;
    const position = Number(seek.value);
    elapsed.textContent = formatTime(position);
    if (Number.isFinite(backingTrack.duration)) backingTrack.currentTime = position;
  });
  const finishSeeking = () => {
    seeking = false;
    updatePosition();
  };
  seek.addEventListener("change", finishSeeking);
  seek.addEventListener("pointercancel", finishSeeking);
  seek.addEventListener("blur", finishSeeking);
  volume.addEventListener("input", () => {
    backingTrack.volume = Number(volume.value) / 100;
    volume.setAttribute("aria-valuetext", `${volume.value}%`);
  });
});
