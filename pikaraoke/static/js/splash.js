const withBasePath = (path) => `${window.pikaraokeConfig.basePath}${path}`;
const socket = window.socket = io({ path: window.pikaraokeConfig.socketioPath });
let mouseTimer = null;
let cursorVisible = false;
let nowPlaying = {};
let octopusInstance = null;
let showMenu = false;
let menuButtonVisible = false;
let autoplayConfirmed = false;
let volume = 0.85;
const playbackStartTimeout = 10000;
const bgMediaResumeDelay = 2000;
let isScoreShown = false;
const hasBgVideo = PikaraokeConfig.hasBgVideo;
let currentVideoUrl = null;
let hlsInstance = null;
let idleTime = 0;
let screensaverTimeoutSeconds = PikaraokeConfig.screensaverTimeout;
let bg_playlist = [];
let bgMediaResumeTimeout = null;
let scoreReviews = {
  low: ["Better luck next time!"],
  mid: ["Not bad!"],
  high: ["Great job!"],
};
let isMaster = false;
let awaitingState = true;
let previewActive = false;
const scoreSounds = new Set();

function updateAudioOutput() {
  const enabled = isMaster && socket.connected && !awaitingState && !previewActive;
  const video = getVideoPlayer(), music = getBackgroundMusicPlayer();
  if (video) video.muted = !enabled || !currentVideoUrl || currentVideoUrl !== nowPlaying.now_playing_url;
  if (music) music.muted = !enabled || !shouldBackgroundMediaPlay();
  for (const sound of scoreSounds) sound.muted = !enabled || !isScoreShown;
}

function silenceScreen() {
  isMaster = false;
  awaitingState = true;
  updateAudioOutput();
  const video = getVideoPlayer();
  if (video) {
    video.pause();
    pkFade.reset(video);
  }
  playBGMusic(false);
}
let uiScale = null;
let clockIntervalId = null;

// Browser detection
const isSafari = /^((?!chrome|android).)*safari/i.test(navigator.userAgent);
const isMobileSafari = isSafari && (/iPhone|iPad|iPod/i.test(navigator.userAgent) || navigator.maxTouchPoints > 1);
const isChrome = /chrome/i.test(navigator.userAgent) && !/edg/i.test(navigator.userAgent);
const isFirefox = /firefox/i.test(navigator.userAgent);
const isEdge = /edg/i.test(navigator.userAgent);
const isSupportedBrowser = isSafari || isChrome || isFirefox || isEdge;

const isMediaPlaying = (media) =>
  !!(
    media.currentTime > 0 &&
    !media.paused &&
    !media.ended &&
    media.readyState > 2
  );

const formatTime = (seconds) => {
  if (isNaN(seconds)) {
    return "00:00";
  }
  const totalSeconds = Math.floor(seconds);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  const formattedMinutes = String(minutes).padStart(2, "0");
  const formattedSeconds = String(secs).padStart(2, "0");
  return `${formattedMinutes}:${formattedSeconds}`;
}

const testAutoplayCapability = async () => {
  // Probe audible autoplay with the short silent clip bundled in this edition.
  try {
    const probe = new Audio(withBasePath("/static/sounds/score-drums.mp3"));
    probe.volume = 0.01;
    await probe.play();
    probe.pause();
  } catch (e) {
    $('#permissions-modal').addClass('is-active');
    return;
  }
  handleConfirmation();
};

const handleConfirmation = () => {
  $('#permissions-modal').removeClass('is-active');
  autoplayConfirmed = true;
  if (socket.connected && awaitingState) socket.emit("register_splash");
  else if (socket.connected) {
    updateBackgroundMediaState(true);
    if (currentVideoUrl && !nowPlaying.is_paused) pkFade.change(false);
  }
};

const hideVideo = () => {
  $("#video-container").hide();
}

const endSong = async (reason = null, showScore = false) => {
  const finishingUrl = currentVideoUrl;
  if (!finishingUrl) return;
  if (showScore && !PikaraokeConfig.disableScore) {
    isScoreShown = true;
    await startScore(withBasePath("/static/"));
    isScoreShown = false;
    scoreSounds.clear();
  }
  if (currentVideoUrl !== finishingUrl) return;
  pkFade.reset(getVideoPlayer());
  currentVideoUrl = null;
  if (hlsInstance) {
    hlsInstance.destroy();
    hlsInstance = null;
  }
  const video = getVideoPlayer();
  video.pause();
  $("#video-source").removeAttr("src");
  video.load();
  hideVideo();
  if (isMaster) {
    socket.emit("end_song", reason);
  } else {
    console.log("Slave active (read-only): skipping end_song emission");
  }
}

const getBackgroundMusicPlayer = () => document.getElementById('background-music');
const getBackgroundVideoPlayer = () => document.getElementById('bg-video');
const getVideoPlayer = () => $("#video")[0]

const getNextBgMusicSong = () => {
  let currentSong = getBackgroundMusicPlayer().getAttribute('src');
  let nextSong = bg_playlist[0];
  if (currentSong) {
    let currentIndex = bg_playlist.indexOf(currentSong);
    if (currentIndex >= 0 && currentIndex < bg_playlist.length - 1) {
      nextSong = bg_playlist[currentIndex + 1];
    }
  }
  return nextSong;
}

const playBGMusic = async (play) => {
  const audio = getBackgroundMusicPlayer();
  if (!audio) return;
  if (!play || !isMaster || awaitingState || previewActive || !socket.connected ||
      !shouldBackgroundMediaPlay() || PikaraokeConfig.disableBgMusic || !bg_playlist.length) {
    $(audio).stop(true, false);
    audio.muted = true;
    audio.pause();
    return;
  }
  if (!audio.getAttribute('src')) audio.src = getNextBgMusicSong();
  audio.muted = false;
  if (!audio.paused) return;
  audio.volume = 0;
  try {
    await audio.play();
    if (!audio.paused && !audio.muted)
      $(audio).stop(true, false).animate({volume: PikaraokeConfig.bgMusicVolume}, 2000);
  } catch { /* blocked or superseded by the song */ }
};

const playBGVideo = async (play) => {
  const bgVideo = getBackgroundVideoPlayer();
  const bgVideoContainer = $('#bg-video-container');

  if (play) {
    if (!hasBgVideo || PikaraokeConfig.disableBgVideo) return;
    if (!autoplayConfirmed) return;

    if (isMediaPlaying(bgVideo)) return;
    $("#bg-video").attr("src", withBasePath("/stream/bg_video"));
    if (bgVideo.readyState <= 2) await bgVideo.load();
    bgVideo.play().catch(() => console.log("Autoplay blocked (video)"));
    bgVideoContainer.fadeIn(2000);
  } else {
    if (bgVideo && isMediaPlaying(bgVideo)) {
      bgVideo.pause();
      bgVideoContainer.fadeOut(2000);
    }
  }
}

const shouldBackgroundMediaPlay = () => {
  return autoplayConfirmed &&
    !nowPlaying.now_playing_url && !nowPlaying.now_playing &&
    !nowPlaying.up_next;
};

const updateBackgroundMediaState = (immediate = false) => {
  // Clear any pending resume
  if (bgMediaResumeTimeout) {
    clearTimeout(bgMediaResumeTimeout);
    bgMediaResumeTimeout = null;
  }

  if (shouldBackgroundMediaPlay()) {
    if (immediate) {
      playBGMusic(true);
      if (hasBgVideo) playBGVideo(true);
    } else {
      bgMediaResumeTimeout = setTimeout(() => {
        bgMediaResumeTimeout = null;
        if (shouldBackgroundMediaPlay()) {
          playBGMusic(true);
          if (hasBgVideo) playBGVideo(true);
        }
      }, bgMediaResumeDelay);
    }
  } else {
    playBGMusic(false);
    playBGVideo(false);
  }
};

const flashNotification = (message, categoryClass) => {
  const sn = $("#splash-notification");
  if (sn.html()) return;
  sn.html(message);
  sn.addClass(categoryClass);
  sn.fadeIn();
  setTimeout(() => {
    sn.fadeOut();
    setTimeout(() => {
      sn.html("");
      sn.removeClass(categoryClass);
    }, 450);
  }, 3000);
}

const setupScreensaver = () => {
  if (screensaverTimeoutSeconds > 0) {
    setInterval(() => {
      let screensaver = document.getElementById('screensaver');
      let video = getVideoPlayer();
      if (isMediaPlaying(video) || cursorVisible) {
        idleTime = 0;
      }
      if (idleTime >= screensaverTimeoutSeconds) {
        if (screensaver.style.visibility === 'hidden') {
          screensaver.style.visibility = 'visible';
          playBGVideo(false);
          startScreensaver(); // depends on upstream screensaver.js import
        }
        if (idleTime > screensaverTimeoutSeconds + 36000) idleTime = screensaverTimeoutSeconds;
      } else {
        if (screensaver.style.visibility === 'visible') {
          screensaver.style.visibility = 'hidden';
          stopScreensaver(); // depends on upstream screensaver.js import
          updateBackgroundMediaState(true);
        }
      }
      idleTime++;
    }, 1000)
  }
}

// Server-rendered once at page load, then kept current from now_playing updates
// because the splash screen is a long-lived display that never reloads.
let sessionName = null;

const renderSessionName = () => {
  $("#session-name")
    .text(sessionName || "")
    .toggle(Boolean(sessionName) && !PikaraokeConfig.hideSessionName);
};

const handleNowPlayingUpdate = (np) => {
  if (!getVideoPlayer() || !socket.connected) return;
  const syncing = awaitingState;
  awaitingState = false;
  nowPlaying = np;
  if (!np.now_playing_url && currentVideoUrl) clearStream();
  updateAudioOutput();
  getVideoPlayer()?.pkRefresh?.();
  if (np.session_name !== sessionName) {
    sessionName = np.session_name;
    renderSessionName();
  }
  if (np.now_playing) {

    // Handle updating now playing HTML
    let nowPlayingHtml = `<span>${np.now_playing}</span> `;
    if (np.now_playing_transpose !== 0) {
      nowPlayingHtml += `<span class='is-size-6 has-text-success'><b>Key</b>: ${getSemitonesLabel(np.now_playing_transpose)} </span>`;
    }
    $("#now-playing-song").html(nowPlayingHtml);
    $("#now-playing-singer").html(np.now_playing_user);
    $("#now-playing").fadeIn();
  } else {
    $("#now-playing").fadeOut();
  }
  if (np.up_next) {
    $("#up-next-song").html(np.up_next);
    $("#up-next-singer").html(np.next_user);
    $("#up-next").fadeIn();
  } else {
    $("#up-next").fadeOut();
  }

  // Update bg music and video state
  if (np.now_playing || np.up_next) {
    idleTime = 0;
  }
  updateBackgroundMediaState();

  const video = getVideoPlayer();

  // Setup ASS subtitle file if found
  const subtitleUrl = np.now_playing_subtitle_url;
  if (octopusInstance) {
    octopusInstance.dispose();
    octopusInstance = null;
  }
  if (subtitleUrl && video) {
    const options = {
      video: video,
      subUrl: subtitleUrl,
      fonts: [
        withBasePath("/static/fonts/Arial.ttf"),
        withBasePath("/static/fonts/DroidSansFallback.ttf"),
      ],
      debug: true,
      workerUrl: withBasePath("/static/js/subtitles-octopus-worker.js")
    };
    try {
      octopusInstance = new SubtitlesOctopus(options);
      if (uiScale) {
        // Find the canvas created by SubtitlesOctopus (sibling of the video)
        const canvas = video.parentNode.querySelector('canvas');
        if (canvas) {
          canvas.style.transform = `scale(${uiScale})`;
          canvas.style.transformOrigin = 'bottom center';
        }
      }
    } catch (e) { console.error(e); }
  }

  if (np.now_playing_url && np.now_playing_url !== currentVideoUrl) {
    pkFade.reset(video);
    currentVideoUrl = np.now_playing_url;
    updateAudioOutput();
    video.pkBegin?.(currentVideoUrl);
    const streamUrl = np.now_playing_url;
    $("#video-source").removeAttr("src");
    video.load();
    $("#video-source").attr("src", streamUrl);

    if (streamUrl.endsWith('.m3u8')) {
      const useNativeHLS = video.canPlayType('application/vnd.apple.mpegurl') && !isChrome && !isEdge && !isMobileSafari;
      if (useNativeHLS) {
        video.src = streamUrl;
      } else {
        if (hlsInstance) { hlsInstance.destroy(); hlsInstance = null; }
        hlsInstance = new Hls({ startPosition: 0 });
        hlsInstance.loadSource(streamUrl);
        hlsInstance.attachMedia(video);
      }
    }

    video.load();
    if (Number.isFinite(np.volume)) {
      volume = np.volume;
      video.volume = volume;
    }

    const duration = $("#duration");
    if (np.now_playing_duration) {
      duration.text(`/${formatTime(np.now_playing_duration)}`);
      duration.show();
    } else {
      duration.hide();
    }

    $("#video-container").show();

    if (np.now_playing_position > 0) {
      video.addEventListener("loadedmetadata", () => {
        if (streamUrl === currentVideoUrl && !video.seeking)
          video.currentTime = np.now_playing_position;
      }, { once: true });
    }
    if (np.is_paused) return;
    video.play().catch(err => {
      console.error('Play failed:', err);
      // Retry once if it was an autoplay block
      setTimeout(() => {
        if (socket.connected && !awaitingState && currentVideoUrl === streamUrl && !nowPlaying.is_paused && !video.ended)
          video.play().catch(() => {});
      }, 1000);
    });

    setTimeout(() => {
      // A seek can briefly lower readyState even though playback already started.
      // A timer from the previous track must never decide the fate of this one.
      if (currentVideoUrl !== streamUrl || nowPlaying.now_playing_url !== streamUrl ||
          video.pkStartedFor === streamUrl || video.ended || video.seeking) return;
      if (!isMediaPlaying(video) && !video.paused && !nowPlaying.is_paused) {
        endSong("failed to start");
      }
    }, playbackStartTimeout);
  } else if (currentVideoUrl && !video.ended) {
    if (syncing && video.readyState && Number.isFinite(np.now_playing_position) &&
        Math.abs(video.currentTime - np.now_playing_position) > (np.is_paused ? 0.12 : 1.5))
      video.currentTime = np.now_playing_position;
    pkFade.change(!!np.is_paused);
  }
}

const setupOverlayMenus = () => {
  if (PikaraokeConfig.hideOverlay) {
    $('#bottom-container').hide();
    $('#top-container').hide();
  }
  $("#menu a").fadeOut(); // start hidden
  const triggerInactivity = () => {
    mouseTimer = null;
    document.body.style.cursor = 'none';
    cursorVisible = false;
    $("#menu a").fadeOut();
    if (PikaraokeConfig.showSplashClock) {
      setTimeout(() => {
        if (!cursorVisible) $("#clock").fadeIn();
      }, 1000);
    }
    menuButtonVisible = false;
  };

  document.onmousemove = function () {
    if (mouseTimer) window.clearTimeout(mouseTimer);
    if (!cursorVisible) {
      document.body.style.cursor = 'default';
      cursorVisible = true;
    }
    if (!menuButtonVisible) {
      $("#menu a").fadeIn();
      $("#clock").hide();
      menuButtonVisible = true;
    }
    mouseTimer = window.setTimeout(triggerInactivity, 5000);
  };

  // Set initial state to hidden
  triggerInactivity();
  $('#menu a').click(function () {
    if (showMenu) {
      $('#menu-container').hide();
      $('#menu-container iframe').attr('src', '');
      showMenu = false;
    } else {
      setUserCookie();
      $("#menu-container").show();
      $("#menu-container iframe").attr("src", withBasePath("/"));
      showMenu = true;
    }
  });
  $('#menu-background').click(function () {
    if (showMenu) {
      $(".navbar-burger").click();
    }
  });
}

const setupVideoPlayer = () => {
  $('#video-container').hide();
  const video = getVideoPlayer();
  video.addEventListener("play", () => {
    $("#video-container").show();
    if (isMaster) {
      const started = currentVideoUrl;
      setTimeout(() => {
        if (started && started === currentVideoUrl && started === nowPlaying.now_playing_url &&
            isMaster && !video.ended && socket.connected) socket.emit("start_song");
      }, 1200);
    }
  });

  pkSeekPlayer(video);
  // Master reports playback position to server
  setInterval(() => {
    if (isMaster && isMediaPlaying(video)) {
      socket.emit("playback_position", video.currentTime);
    }
  }, 1000);

  video.addEventListener("ended", () => {
    if (video.ended && !video.seeking && currentVideoUrl && currentVideoUrl === nowPlaying.now_playing_url)
      endSong("complete", true);
  });
  video.addEventListener("timeupdate", (e) => { $("#current").text(formatTime(video.currentTime)); });
  $("#video source")[0].addEventListener("error", (e) => {
    if (video.error && !video.seeking && isMediaPlaying(video)) {
      endSong("error while playing");
    }
  });
  window.addEventListener(
    'beforeunload',
    function (event) {
      if (isMediaPlaying(video)) {
        endSong("splash screen closed");
      }
    },
    true
  );
}

const setupBackgroundMusicPlayer = () => {
  $.get(withBasePath("/bg_playlist"), function (data) {
    if (data) bg_playlist = data;
    if (shouldBackgroundMediaPlay()) playBGMusic(true);
  });
  const bgMusic = getBackgroundMusicPlayer();
  bgMusic.addEventListener("ended", async () => {
    bgMusic.setAttribute('src', getNextBgMusicSong());
    playBGMusic(true);
  });
}

const handleUnsupportedBrowser = () => {
  if (!isSupportedBrowser) {
    let modalContents = document.getElementById("permissions-modal-content");
    let warningMessage = document.createElement("p");
    warningMessage.classList.add("notification", "is-warning");
    warningMessage.innerHTML =
      PikaraokeConfig.translations.unsupportedBrowser;
    modalContents.prepend(warningMessage);
  }
}

const startClock = () => {
  if (clockIntervalId) return;
  const update = () => {
    const el = document.getElementById('clock');
    if (el) el.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });
  };
  update();
  clockIntervalId = setInterval(update, 1000);
}

const stopClock = () => {
  if (!clockIntervalId) return;
  clearInterval(clockIntervalId);
  clockIntervalId = null;
}

const toggleBGMedia = (configKey, playFn, disabled) => {
  PikaraokeConfig[configKey] = disabled;
  disabled ? playFn(false) : shouldBackgroundMediaPlay() && playFn(true);
};

const PREFERENCE_EFFECTS = {
  disable_bg_video:    (v) => toggleBGMedia("disableBgVideo", playBGVideo, v),
  disable_bg_music:    (v) => toggleBGMedia("disableBgMusic", playBGMusic, v),
  disable_score:       (v) => { PikaraokeConfig.disableScore = v; },
  show_splash_clock:   (v) => {
    PikaraokeConfig.showSplashClock = v;
    v ? startClock() : (stopClock(), $("#clock").hide());
  },
  hide_overlay:        (v) => {
    PikaraokeConfig.hideOverlay = v;
    $("#bottom-container, #top-container").toggle(!v);
  },
  hide_url:            (v) => { $("#qr-code, #screensaver-qr").toggle(!v); },
  hide_logo:           (v) => { $("#logo-container img.logo").toggle(!v); },
  hide_session_name:   (v) => {
    PikaraokeConfig.hideSessionName = v;
    renderSessionName();
  },
  bg_music_volume:     (v) => {
    PikaraokeConfig.bgMusicVolume = v;
    const player = getBackgroundMusicPlayer();
    if (isMediaPlaying(player)) $(player).animate({ volume: v }, 1000);
  },
  screensaver_timeout: (v) => {
    screensaverTimeoutSeconds = v;
    PikaraokeConfig.screensaverTimeout = v;
  },
};

const parsePreferenceValue = (value) => {
  if (typeof value !== "string") return value;
  if (value === "True") return true;
  if (value === "False") return false;
  const num = Number(value);
  return !isNaN(num) && value.trim() !== "" ? num : value;
};

const applyPreferenceUpdate = (data) => {
  const effect = PREFERENCE_EFFECTS[data.key];
  if (effect) effect(parsePreferenceValue(data.value));
};

const applyPreferencesReset = (defaults) => {
  Object.entries(defaults).forEach(([key, value]) => applyPreferenceUpdate({ key, value }));
};

// PiKaraoke 1.23.0 • pause, resume and volume handling
// Keep the chosen volume independent from the temporary animation level.
const pkFade = (() => {
  const f = {gain:1};
  let generation=0, mode='idle', level=1;
  const clamp = x => Math.min(1,Math.max(0,x));
  function stop(){
    generation++;
    $(f).stop(true,false);
    mode='idle';
  }
  function reset(video){
    const changing=mode!=='idle';
    stop();
    f.gain=1;
    if(changing && video) video.volume=level;
  }
  function setVolume(val){
    const video=getVideoPlayer();
    const requested=mode==='idle'?video.volume:level;
    const n=val==='up'?requested+.1:val==='down'?requested-.1:Number(val);
    if(!Number.isFinite(n)) return;
    level=clamp(n);
    video.volume=level*f.gain;
  }
  function change(pausing){
    const video=getVideoPlayer(), url=currentVideoUrl;
    const direction=pausing?'out':'in';
    if(!url || !video || video.ended || mode===direction)return;
    if(mode==='idle'){
      if(pausing===video.paused)return;
      level=video.volume;
      f.gain=video.paused?0:1;
    }
    stop();
    mode=direction;
    const id=generation;
    const live=()=>generation===id && currentVideoUrl===url;
    function animate(){
      if(!live())return;
      $(f).animate({gain:pausing?0:1},{
        duration:1000, easing:'swing',
        step(gain){if(live())video.volume=clamp(level*gain);},
        complete(){
          if(!live())return;
          if(pausing){
            video.pause();
            if(isMaster && socket.connected)socket.emit('playback_position',video.currentTime);
          }
          reset(video);
        }
      });
    }
    if(!pausing && video.paused){
      f.gain=0;
      video.volume=0;
      // Do not spend the fade-in waiting for media to buffer.
      video.play().then(animate).catch(()=>{
        if(live())reset(video);
      });
    }else animate();
  }
  return {reset,setVolume,change};
})();

function clearStream() {
  const video = getVideoPlayer();
  currentVideoUrl = null;
  if (!video) return;
  video.muted = true;
  video.pkBegin?.(null);
  video.pause();
  pkFade.reset(video);
  if (hlsInstance) { hlsInstance.destroy(); hlsInstance = null; }
  video.removeAttribute('src');
  $("#video-source").removeAttr('src');
  video.load();
  hideVideo();
}

const setupSocketEvents = () => {
  socket.on('pk_preview_active', active => {
    previewActive = active;
    updateAudioOutput();
    if (autoplayConfirmed) updateBackgroundMediaState();
  });
  socket.on('pk_seek', cmd => getVideoPlayer()?.pkSeekJump?.(cmd, cmd.url));
  socket.on('connect', () => {
    console.log('Socket connected');
    socket.emit("register_splash");
  });
  socket.on('splash_role', (role) => {
    if (isMaster !== (role === "master")) awaitingState = true;
    isMaster = (role === "master");
    updateAudioOutput();
    console.log("Splash role assigned:", role, isMaster ? "(Master active)" : "(Slave active - read-only)");
  });
  socket.on('connect_error', (error) => {
    console.error('Connection error:', error);
    flashNotification(PikaraokeConfig.translations.socketConnectionLost, "is-danger");
  });
  socket.on('disconnect', (reason) => {
    silenceScreen();
    console.warn('Socket disconnected:', reason);
    flashNotification(PikaraokeConfig.translations.socketConnectionLost, "is-danger");
  });
  socket.on('pause', () => pkFade.change(true));
  socket.on('play', () => pkFade.change(false));
  socket.on('skip', clearStream);
  socket.on('volume', val => pkFade.setVolume(val));
  socket.on('restart', () => {
    const video = getVideoPlayer();
    video.currentTime = 0;
    pkFade.change(false);
  });
  socket.on("notification", (data) => {
    const notification = data.split("::");
    const message = notification[0];
    const categoryClass = notification.length > 1 ? notification[1] : "is-primary";
    flashNotification(message, categoryClass);
    if (isMaster) {
      socket.emit("clear_notification");
    }
  });
  socket.on("now_playing", handleNowPlayingUpdate);
  socket.on("preferences_update", applyPreferenceUpdate);
  socket.on("preferences_reset", applyPreferencesReset);
  socket.on("score_phrases_update", (phrases) => { scoreReviews = phrases; });

  socket.on("playback_position", (position) => {
    if (!isMaster) {
      const video = getVideoPlayer();
      if (currentVideoUrl && video?.readyState && !video.seeking && Number.isFinite(position)) {
        if (Math.abs(video.currentTime - position) > (nowPlaying.is_paused ? 0.12 : 0.45)) {
          console.log("Slave drifting, syncing position to:", position);
          video.currentTime = position;
        }
      }
    }
  });
}

const handleSocketRecovery = () => {
  // Keep one socket and one set of handlers across reconnects and BFCache restores.
  const recover = () => {
    if (!socket.connected) socket.connect();
    else if (autoplayConfirmed) socket.emit("register_splash");
  };
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) recover();
  });
  window.addEventListener("pagehide", () => { silenceScreen(); socket.disconnect(); });
  window.addEventListener("pageshow", e => { if (e.persisted) recover(); });
};

const setupUIScaling = () => {
  const urlParams = new URLSearchParams(window.location.search);
  const rawScale = urlParams.get('scale');
  if (!rawScale) return;
  uiScale = parseFloat(rawScale) || 1;

  const scaleTargets = [
    { selector: '#logo-container img.logo', origin: null },
    { selector: '#session-name', origin: null },
    { selector: '#top-container', origin: 'top right' },
    { selector: '#ap-container', origin: 'top left' },
    { selector: '#qr-code', origin: 'bottom left' },
    { selector: '#up-next', origin: 'bottom right' },
    { selector: '#dvd', origin: null },
    { selector: '#your-score-text', origin: null },
    { selector: '#score-number-text', origin: null },
    { selector: '#score-review-text', origin: null },
    { selector: '#splash-notification', origin: 'top left' },
    { selector: '#clock', origin: 'top left' },
  ];

  scaleTargets.forEach(({ selector, origin }) => {
    const el = document.querySelector(selector);
    if (el) {
      el.style.transform = `scale(${uiScale})`;
      if (origin) el.style.transformOrigin = origin;
    }
  });
}

// Document ready procedures

$(function () {
  // Setup various features and listeners
  setupUIScaling();
  if (PikaraokeConfig.showSplashClock) startClock();
  setupScreensaver();
  setupOverlayMenus();
  setupVideoPlayer();
  setupBackgroundMusicPlayer();

  // Handle browser compatibility
  handleUnsupportedBrowser();
  testAutoplayCapability();
});


// Setup sockets and recovery outside of document ready to prevent race conditions
setupSocketEvents();
handleSocketRecovery();

// Fallback: if socket connected before listeners were attached, register now
if (socket.connected) {
  console.log('Socket already connected, registering splash...');
  socket.emit("register_splash");
}


function pkSeekPlayer(video) {
  const panel=document.createElement('div');
  panel.id='pk-seek-player';
  panel.style.cssText='display:none;position:fixed;bottom:4%;left:50%;transform:translateX(-50%);width:min(640px,96vw);box-sizing:border-box;padding:6px 16px 12px;background:rgba(9,17,25,.95);border:1px solid #3d555b;border-radius:18px;box-shadow:0 6px 36px #0007;z-index:99999';
  document.body.appendChild(panel);
  const status=document.createElement('div');
  status.setAttribute('role','status');
  status.style.cssText='font:14px system-ui;color:#fee19a;text-align:center';
  const bar=pkSeekBar(panel,jump,note);
  panel.appendChild(status);
  window.pkEpisodeButton(panel,()=>nowPlaying,video,text=>{show();note(text)});
  let hideTimer,msgTimer,retry,pending=null;
  const nextLabel=document.getElementById('up-next');
  function visibility(open){
    panel.style.display=open?'block':'none';
    if(!nextLabel)return;
    if(!open){nextLabel.style.visibility='';return;}
    const box=panel.getBoundingClientRect(),label=nextLabel.getBoundingClientRect();
    nextLabel.style.visibility=label.left<box.right && label.bottom>box.top?'hidden':'';
  }
  function duration(){
    const d=Number(nowPlaying.now_playing_duration);
    return d>0?d:(Number.isFinite(video.duration)?video.duration:0);
  }
  function live(url){return !!url && url===currentVideoUrl && url===nowPlaying.now_playing_url && !video.ended;}
  function active(){return !document.querySelector("#pkCapture")&&live(currentVideoUrl)&&video.readyState>=1&&!showMenu;}
  function refresh(){
    if(!active()){visibility(false);return;}
    bar.update(currentVideoUrl,pending?.goal??video.currentTime,duration(),nowPlaying);
  }
  function hide(){
    if(bar.dragging){hideTimer=setTimeout(hide,500);return;}
    visibility(false);
  }
  function show(){
    refresh();
    if(!active())return;
    visibility(true);
    clearTimeout(hideTimer);
    hideTimer=setTimeout(hide,3200);
  }
  function note(text){
    clearTimeout(msgTimer);
    status.textContent=text;
    if(text)msgTimer=setTimeout(()=>status.textContent='',2900);
  }
  function cancel(){
    clearTimeout(retry);pending=null;
  }
  video.pkBegin=url=>{
    cancel();note('');video.pkStartedFor=null;
    bar.update(url,0,0,nowPlaying);
    visibility(false);
  };
  video.pkRefresh=refresh;
  function apply(){
    const req=pending;
    if(!req || !live(req.url)){cancel();return;}
    const ranges=video.seekable;
    const limit=ranges.length?ranges.end(ranges.length-1):0;
    const full=Number(nowPlaying.now_playing_duration);
    const partial=full>0 && limit<full-0.65;
    // The end of an EVENT playlist grows while FFmpeg writes it.
    // Never clamp a forward request onto the temporary end of the playlist.
    const safe=partial?Math.max(0,limit-1.5):Math.max(0,limit-.5);
    if(video.pkStartedFor===req.url && ranges.length && !video.seeking && video.readyState>=2 &&
       (!partial||req.goal<=safe) && (full>0||req.goal<=limit)){
      const goal=Math.min(req.goal,safe);
      for(let i=0;i<ranges.length;i++){
        const start=ranges.start(i),stop=ranges.end(i);
        if(goal>=start-.15 && goal<stop){
          cancel();note('');
          try{video.currentTime=Math.max(start,goal);}
          catch{note('Не удалось перейти к выбранному месту');}
          return;
        }
      }
    }
    if(performance.now()>=req.until){
      cancel();refresh();show();note('Фрагмент пока недоступен. Повторите позже.');
      return;
    }
    if(!status.textContent)note('Ждём фрагмент '+formatTime(req.goal)+'…');
    retry=setTimeout(apply,180);
  }
  function jump(cmd,url){
    if(!live(url))return;
    const target=cmd.at??((pending?.goal??video.currentTime)+cmd.delta);
    if(!Number.isFinite(target))return;
    const d=Number(nowPlaying.now_playing_duration);
    const goal=Math.max(0,d>0?Math.min(target,d-.8):target);
    cancel();
    pending={url,goal,until:performance.now()+8500};
    show();
    retry=setTimeout(apply,110);
  }
  video.addEventListener('playing',()=>{
    if(live(currentVideoUrl))video.pkStartedFor=currentVideoUrl;
    refresh();
  });
  video.addEventListener('timeupdate',refresh);
  video.addEventListener('emptied',hide);
  video.addEventListener('seeked',()=>{
    refresh();
    if(isMaster && live(currentVideoUrl) && socket.connected)
      socket.emit('playback_position',video.currentTime);
  });
  document.addEventListener('pointermove',show);
  document.addEventListener('pointerdown',show);
  document.addEventListener('keydown',e=>{
    if(!isMaster||!active()||e.ctrlKey||e.altKey||e.metaKey||e.target.isContentEditable||
       (e.target.matches?.('input,textarea,select,button,a')&&!panel.contains(e.target)))return;
    if(e.code==='Space'){
      e.preventDefault();
      if(!e.repeat){show();bar.toggle();}
      return;
    }
    if(e.key!=='ArrowLeft' && e.key!=='ArrowRight')return;
    e.preventDefault();
    if(e.target===panel.querySelector('input'))e.target.blur();
    jump({delta:(e.key==='ArrowLeft'?-1:1)*(e.shiftKey?30:10)},currentVideoUrl);
  });
  video.pkSeekJump=jump;
}
