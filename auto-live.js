import { initializeApp, getApps } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import {
  getFirestore,
  doc,
  collection,
  addDoc,
  query,
  orderBy,
  limit,
  onSnapshot,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";

const firebaseConfig = {
  apiKey: "AIzaSyBITIN70jLaM8XCXhCjYKbg2uhdG6yFOS4",
  authDomain: "taskora-b2b29.firebaseapp.com",
  projectId: "taskora-b2b29",
  storageBucket: "taskora-b2b29.firebasestorage.app",
  messagingSenderId: "376297360134",
  appId: "1:376297360134:web:ba6ab17055df42a8e36c87",
  measurementId: "G-9803M7DPM5"
};

const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
const db = (window.tkFirebase && window.tkFirebase.db) ? window.tkFirebase.db : getFirestore(app);
const auth = getAuth(app);
window.tkFirebase = Object.assign({}, window.tkFirebase || {}, { app, db, auth });

const LIVE_DOC_REF = doc(db, "siteStatus", "adminLive");
const QUEUE_COL_REF = collection(db, "liveBroadcastQueue");
const PRIVATE_COMMENTS_REF = collection(db, "livePrivateComments");

const AUTO_VOICE_STORAGE_KEY = "tkAutoLiveVoiceEnabled";

let tkAudioCtx = null;
let tkVoiceQueue = [];
let tkIsPlayingQueue = false;
let tkSeenQueueIds = new Set();
let tkQueueInitialized = false;
let tkCommentsEnabledState = true;
let tkLocalCommentLock = false;
let tkLiveCountdownInterval = null;
let tkAudioUnlocked = false;
let tkVoiceEnabled = readSavedVoicePref();
let tkFallbackUnsub = null;

function readSavedVoicePref() {
  try {
    const saved = localStorage.getItem(AUTO_VOICE_STORAGE_KEY);
    return saved === null ? true : saved === "true";
  } catch (_) {
    return true;
  }
}

function saveVoicePref(enabled) {
  try {
    localStorage.setItem(AUTO_VOICE_STORAGE_KEY, String(Boolean(enabled)));
  } catch (_) {}
}

function resolveCurrentUserInfo() {
  let name = String(window.tkCurrentUserName || window.tkUserName || "").trim();
  let phone = String(window.tkCurrentUserPhone || window.tkUserPhone || "").trim();

  const keys = [
    "tkUserName", "userName", "currentUserName", "tk_user_name",
    "tkUserPhone", "userPhone", "currentUserPhone", "tk_user_phone",
    "tkCurrentUser", "currentUser", "taskoraUser", "loggedInUser", "user"
  ];

  for (const k of keys) {
    try {
      const raw = localStorage.getItem(k);
      if (!raw) continue;
      if (raw.trim().startsWith("{")) {
        const obj = JSON.parse(raw);
        if (!name) name = String(obj.name || obj.fullName || obj.userName || obj.displayName || "").trim();
        if (!phone) phone = String(obj.phone || obj.mobile || obj.phoneNumber || obj.userPhone || "").trim();
      } else {
        if (k.toLowerCase().includes("name") && !name) name = raw.trim();
        if (k.toLowerCase().includes("phone") && !phone) phone = raw.trim();
      }
    } catch (_) {}
  }

  try {
    const u = auth && auth.currentUser;
    if (u) {
      if (!name && u.displayName) name = String(u.displayName).trim();
      if (!phone && u.phoneNumber) phone = String(u.phoneNumber).trim();
      if (!phone && u.email && u.email.endsWith("@taskora.app")) {
        phone = u.email.replace("@taskora.app", "").trim();
      }
    }
  } catch (_) {}

  if (!name) name = "ইউজার";
  return { userName: name, userPhone: phone };
}

function callNativeTtsSpeak(text, gender = "female") {
  try {
    if (window.AndroidTTS && typeof window.AndroidTTS.speak === "function") {
      window.AndroidTTS.speak(String(text), String(gender || "female"));
      return true;
    }
  } catch (_) {}
  return false;
}

function callNativeTtsStop() {
  try {
    if (window.AndroidTTS && typeof window.AndroidTTS.stop === "function") {
      window.AndroidTTS.stop();
    }
  } catch (_) {}
}

function stopVoicePlayback(clearQueue = false) {
  if (clearQueue) tkVoiceQueue = [];
  tkIsPlayingQueue = false;
  callNativeTtsStop();
  try {
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  } catch (_) {}
}

function syncVoiceToggleUi() {
  const btn = document.getElementById("tkUserEnableAudioBtn");
  if (!btn) return;
  if (tkVoiceEnabled) {
    btn.textContent = tkAudioUnlocked ? "🔊 অটো ভয়েস ON" : "🔊 ভয়েস চালু";
    btn.style.background = "#16a34a";
  } else {
    btn.textContent = "🔇 ভয়েস OFF";
    btn.style.background = "#dc2626";
  }
}

function setVoiceStatusNote(msg, isErr = false) {
  const el = document.getElementById("tkUserVoiceStatusNote");
  if (!el) return;
  if (!msg) {
    el.style.display = "none";
    el.textContent = "";
    return;
  }
  el.style.display = "block";
  el.style.color = isErr ? "#fca5a5" : "#fde68a";
  el.textContent = msg;
}

function ensureAudioContext() {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;
  if (!tkAudioCtx) {
    tkAudioCtx = new AudioCtx();
  }
  if (tkAudioCtx.state === "suspended") {
    tkAudioCtx.resume().then(() => {
      tkAudioUnlocked = true;
      syncVoiceToggleUi();
    }).catch(() => {});
  } else if (tkAudioCtx.state === "running") {
    tkAudioUnlocked = true;
    syncVoiceToggleUi();
  }
  return tkAudioCtx;
}

function getOrCreateLivePopup() {
  let popup = document.getElementById("tkUserLivePopup");
  if (popup) return popup;

  popup = document.createElement("div");
  popup.id = "tkUserLivePopup";
  popup.style.cssText = [
    "position:fixed",
    "left:12px",
    "right:12px",
    "bottom:14px",
    "z-index:99999",
    "display:none",
    "background:#0f172a",
    "color:#ffffff",
    "border:1px solid rgba(255,255,255,0.16)",
    "border-radius:16px",
    "padding:14px 16px",
    "box-shadow:0 16px 36px rgba(15,23,42,0.35)",
    "font-family:system-ui,-apple-system,sans-serif"
  ].join(";");

  popup.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
      <div style="display:flex;align-items:center;gap:8px;">
        <span style="display:inline-block;width:9px;height:9px;border-radius:999px;background:#ef4444;"></span>
        <strong style="font-size:13.5px;">TASKORA LIVE</strong>
        <span id="tkUserLiveSpeakerBadge" style="background:rgba(255,255,255,0.14);padding:2px 9px;border-radius:999px;font-size:11.5px;font-weight:700;">অ্যাডমিন ১</span>
      </div>
      <div style="display:flex;align-items:center;gap:6px;">
        <button type="button" id="tkUserEnableAudioBtn" style="background:#16a34a;color:#fff;border:none;padding:5px 10px;border-radius:8px;font-size:11.5px;font-weight:700;cursor:pointer;">🔊 ভয়েস চালু</button>
        <button type="button" id="tkUserHidePopupBtn" style="background:rgba(255,255,255,0.14);color:#fff;border:none;padding:5px 9px;border-radius:8px;font-size:11.5px;font-weight:700;cursor:pointer;">✕</button>
      </div>
    </div>

    <div id="tkUserBannerArea" style="display:none;margin-top:9px;padding:8px 11px;border-radius:10px;background:rgba(255,255,255,0.09);border-left:3px solid #38bdf8;font-size:12.5px;color:#e2e8f0;word-break:break-word;"></div>

    <div id="tkUserCountdownArea" style="display:none;margin-top:10px;font-size:13px;font-weight:700;color:#fde68a;"></div>

    <div id="tkUserVoiceStatusNote" style="display:none;margin-top:8px;font-size:12px;font-weight:600;word-break:break-word;"></div>

    <div id="tkUserCommentSection" style="margin-top:10px;display:flex;gap:8px;align-items:center;">
      <input type="text" id="tkUserPrivateCommentInp" placeholder="লাইভ কমেন্ট লিখুন (শুধু অ্যাডমিন দেখবে)..." style="flex:1;padding:9px 11px;border-radius:10px;border:1px solid rgba(255,255,255,0.22);background:rgba(255,255,255,0.08);color:#ffffff;font-size:12.5px;outline:none;" />
      <button type="button" id="tkUserSendCommentBtn" style="background:#2563eb;color:#ffffff;border:none;padding:9px 13px;border-radius:10px;font-size:12.5px;font-weight:700;cursor:pointer;">পাঠান</button>
    </div>
    <div id="tkUserCommentStatus" style="display:none;margin-top:6px;font-size:11.5px;color:#93c5fd;"></div>
    <div id="tkUserCommentDisabledNote" style="display:none;margin-top:8px;font-size:12px;color:#fca5a5;font-weight:600;">এই মুহূর্তে কমেন্ট বন্ধ আছে।</div>
  `;

  document.body.appendChild(popup);
  syncVoiceToggleUi();

  document.getElementById("tkUserEnableAudioBtn").addEventListener("click", () => {
    tkVoiceEnabled = !tkVoiceEnabled;
    saveVoicePref(tkVoiceEnabled);

    if (!tkVoiceEnabled) {
      stopVoicePlayback(false);
      setVoiceStatusNote("ভয়েস বন্ধ করা হয়েছে।", true);
      syncVoiceToggleUi();
      return;
    }

    const ctx = ensureAudioContext();
    if (ctx && ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    tkAudioUnlocked = true;
    syncVoiceToggleUi();

    try {
      if ("speechSynthesis" in window) {
        const ping = new SpeechSynthesisUtterance(" ");
        ping.volume = 0;
        window.speechSynthesis.speak(ping);
      }
    } catch (_) {}

    setVoiceStatusNote("ভয়েস চালু হয়েছে।");
    if (!tkIsPlayingQueue && tkVoiceQueue.length > 0) {
      processNextQueueItem();
    }
  });

  document.getElementById("tkUserHidePopupBtn").addEventListener("click", () => {
    popup.style.display = "none";
  });

  const setCommentStatus = (msg, isErr = false) => {
    const st = document.getElementById("tkUserCommentStatus");
    if (!st) return;
    st.style.display = "block";
    st.style.color = isErr ? "#fca5a5" : "#86efac";
    st.textContent = msg;
  };

  const sendComment = async () => {
    if (!tkCommentsEnabledState) return;
    const inp = document.getElementById("tkUserPrivateCommentInp");
    const txt = inp ? inp.value.trim() : "";
    if (!txt) return;

    const { userName, userPhone } = resolveCurrentUserInfo();

    tkLocalCommentLock = true;
    try {
      await addDoc(PRIVATE_COMMENTS_REF, {
        comment: txt,
        userName,
        userPhone,
        createdAt: serverTimestamp()
      });
      inp.value = "";
      setCommentStatus("পাঠানো হয়েছে");
    } catch (err) {
      console.warn("auto-live comment error:", err);
      setCommentStatus("পাঠানো যায়নি", true);
    } finally {
      setTimeout(() => {
        tkLocalCommentLock = false;
      }, 250);
    }
  };

  document.getElementById("tkUserSendCommentBtn").addEventListener("click", sendComment);
  document.getElementById("tkUserPrivateCommentInp").addEventListener("keypress", (e) => {
    if (e.key === "Enter") sendComment();
  });

  return popup;
}

function applyBannerText(bannerText) {
  getOrCreateLivePopup();
  const area = document.getElementById("tkUserBannerArea");
  if (!area) return;
  const clean = String(bannerText || "").trim();
  if (!clean) {
    area.style.display = "none";
    area.textContent = "";
    return;
  }
  area.style.display = "block";
  area.textContent = clean;
}

function applyCommentsState(enabled) {
  if (tkLocalCommentLock) return;
  tkCommentsEnabledState = enabled !== false;
  getOrCreateLivePopup();

  const sec = document.getElementById("tkUserCommentSection");
  const note = document.getElementById("tkUserCommentDisabledNote");
  const inp = document.getElementById("tkUserPrivateCommentInp");
  const btn = document.getElementById("tkUserSendCommentBtn");

  if (sec) sec.style.display = tkCommentsEnabledState ? "flex" : "none";
  if (note) note.style.display = tkCommentsEnabledState ? "none" : "block";
  if (inp) inp.disabled = !tkCommentsEnabledState;
  if (btn) btn.disabled = !tkCommentsEnabledState;
}

function startUserCountdown(seconds) {
  if (tkLiveCountdownInterval) {
    clearInterval(tkLiveCountdownInterval);
    tkLiveCountdownInterval = null;
  }
  const popup = getOrCreateLivePopup();
  const cdArea = document.getElementById("tkUserCountdownArea");
  let left = Number(seconds || 0);

  if (!cdArea) return;
  if (left <= 0) {
    cdArea.style.display = "none";
    cdArea.textContent = "";
    return;
  }

  popup.style.display = "block";
  cdArea.style.display = "block";
  cdArea.textContent = `লাইভ শুরু হতে বাকি: ${left} সেকেন্ড`;

  tkLiveCountdownInterval = setInterval(() => {
    left -= 1;
    if (left > 0) {
      cdArea.textContent = `লাইভ শুরু হতে বাকি: ${left} সেকেন্ড`;
    } else {
      clearInterval(tkLiveCountdownInterval);
      tkLiveCountdownInterval = null;
      cdArea.style.display = "none";
      cdArea.textContent = "";
    }
  }, 1000);
}

function speakRoboticUtterance(text, gender = "female", onComplete) {
  const cleanText = String(text || "").trim();
  if (!tkVoiceEnabled || !cleanText) {
    if (onComplete) onComplete();
    return;
  }

  let finished = false;
  let started = false;
  let nativeTriggered = false;
  const finishOnce = () => {
    if (finished) return;
    finished = true;
    clearTimeout(fallbackTimer);
    clearTimeout(nativeCheckTimer);
    if (onComplete) onComplete();
  };

  const estimatedMs = Math.min(25000, Math.max(4000, cleanText.length * 140));
  const fallbackTimer = setTimeout(finishOnce, estimatedMs);

  const triggerNativeFallback = () => {
    if (nativeTriggered) return;
    nativeTriggered = true;
    if (callNativeTtsSpeak(cleanText, gender)) {
      setVoiceStatusNote("🔊 অ্যাপ ভয়েস চলছে...");
    } else {
      setVoiceStatusNote(`🎙️ ${cleanText}`);
    }
  };

  const nativeCheckTimer = setTimeout(() => {
    if (!finished && !started) {
      triggerNativeFallback();
    }
  }, 1200);

  if (!("speechSynthesis" in window)) {
    triggerNativeFallback();
    return;
  }

  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(cleanText);
    const voices = window.speechSynthesis.getVoices() || [];
    const bnVoices = voices.filter((v) => /bn|bd/i.test(v.lang));
    const pool = bnVoices.length ? bnVoices : voices;
    const matched =
      pool.find((v) =>
        gender === "male"
          ? /male|david|ravi|prabhat|rishikesh/i.test(v.name)
          : /female|zira|heera|aria|samantha/i.test(v.name)
      ) || pool[0];

    if (matched) {
      utter.voice = matched;
      utter.lang = matched.lang;
    } else {
      utter.lang = "bn-BD";
    }

    utter.pitch = gender === "male" ? 0.65 : 1.25;
    utter.rate = gender === "male" ? 0.92 : 0.96;
    utter.volume = 0.78;

    utter.onstart = () => {
      started = true;
      clearTimeout(nativeCheckTimer);
      setVoiceStatusNote("🔊 ভয়েস চলছে...");
    };
    utter.onend = () => {
      setVoiceStatusNote("");
      finishOnce();
    };
    utter.onerror = () => {
      if (!started) triggerNativeFallback();
      finishOnce();
    };

    window.speechSynthesis.speak(utter);
  } catch (err) {
    console.warn("auto-live speechSynthesis error:", err);
    triggerNativeFallback();
    finishOnce();
  }
}

async function playRoboticRecordedAudio(audioSrc, gender = "female", onComplete) {
  if (!tkVoiceEnabled) {
    if (onComplete) onComplete();
    return;
  }
  const ctx = ensureAudioContext();
  if (!ctx || !audioSrc) {
    if (onComplete) onComplete();
    return;
  }
  try {
    if (ctx.state === "suspended") {
      await ctx.resume().catch(() => {});
    }
    const res = await fetch(audioSrc);
    const arrBuf = await res.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arrBuf);

    if (!tkVoiceEnabled) {
      if (onComplete) onComplete();
      return;
    }

    const srcNode = ctx.createBufferSource();
    srcNode.buffer = decoded;
    srcNode.playbackRate.value = gender === "male" ? 0.92 : 1.05;

    const shelf = ctx.createBiquadFilter();
    shelf.type = "highshelf";
    shelf.frequency.value = 1800;
    shelf.gain.value = 4.5;

    const modGain = ctx.createGain();
    modGain.gain.value = 2.0;

    const lfo = ctx.createOscillator();
    lfo.type = "sine";
    lfo.frequency.value = gender === "male" ? 32 : 44;

    const lfoDepth = ctx.createGain();
    lfoDepth.gain.value = 0.08;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -14;
    compressor.knee.value = 18;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.005;
    compressor.release.value = 0.15;

    lfo.connect(lfoDepth);
    lfoDepth.connect(modGain.gain);

    srcNode.connect(shelf);
    shelf.connect(modGain);
    modGain.connect(compressor);
    compressor.connect(ctx.destination);

    setVoiceStatusNote("🔊 রেকর্ড ভয়েস চলছে...");
    lfo.start();
    srcNode.start();
    srcNode.onended = () => {
      try { lfo.stop(); } catch (_) {}
      setVoiceStatusNote("");
      if (onComplete) onComplete();
    };
  } catch (err) {
    console.warn("auto-live audio decode/play error:", err);
    if (onComplete) onComplete();
  }
}

function processNextQueueItem() {
  if (!tkVoiceEnabled || tkIsPlayingQueue || tkVoiceQueue.length === 0) return;
  tkIsPlayingQueue = true;

  const popup = getOrCreateLivePopup();
  popup.style.display = "block";

  const nextItem = tkVoiceQueue.shift();
  const speakerName = nextItem.senderRole === "admin2" ? "অ্যাডমিন ২" : "অ্যাডমিন ১";
  const badge = document.getElementById("tkUserLiveSpeakerBadge");
  if (badge) badge.textContent = speakerName;

  const done = () => {
    tkIsPlayingQueue = false;
    processNextQueueItem();
  };

  if (nextItem.type === "audio" && nextItem.audioSrc) {
    playRoboticRecordedAudio(nextItem.audioSrc, nextItem.gender || "female", done);
  } else if (nextItem.type === "text" && nextItem.text) {
    speakRoboticUtterance(nextItem.text, nextItem.gender || "female", done);
  } else {
    done();
  }
}

function enqueueVoiceItem(item) {
  tkVoiceQueue.push(item);
  if (tkVoiceEnabled) {
    processNextQueueItem();
  }
}

function handleQueueSnapshot(snap) {
  if (!tkQueueInitialized) {
    tkQueueInitialized = true;
    snap.docs.forEach((d) => tkSeenQueueIds.add(d.id));
    return;
  }

  const freshDocs = snap.docs
    .filter((d) => !tkSeenQueueIds.has(d.id))
    .reverse();

  freshDocs.forEach((d) => {
    tkSeenQueueIds.add(d.id);
    const item = d.data() || {};
    enqueueVoiceItem({
      type: item.type || "text",
      text: item.text || "",
      audioSrc: item.audioSrc || "",
      gender: item.gender || "female",
      senderRole: item.senderRole || "admin1"
    });
  });
}

function initAutoLive() {
  getOrCreateLivePopup();

  if ("speechSynthesis" in window && typeof window.speechSynthesis.getVoices === "function") {
    try { window.speechSynthesis.getVoices(); } catch (_) {}
    window.speechSynthesis.onvoiceschanged = () => {
      try { window.speechSynthesis.getVoices(); } catch (_) {}
    };
  }

  const unlockOnce = () => {
    if (tkVoiceEnabled) ensureAudioContext();
    document.removeEventListener("touchstart", unlockOnce);
    document.removeEventListener("click", unlockOnce);
  };
  document.addEventListener("touchstart", unlockOnce, { passive: true });
  document.addEventListener("click", unlockOnce, { passive: true });

  onSnapshot(
    LIVE_DOC_REF,
    (snap) => {
      if (!snap.exists()) return;
      const data = snap.data() || {};
      const popup = getOrCreateLivePopup();

      applyBannerText(data.bannerText || "");
      applyCommentsState(data.commentsEnabled !== false);

      if (data.activeSpeaker) {
        const badge = document.getElementById("tkUserLiveSpeakerBadge");
        if (badge && !tkIsPlayingQueue) {
          badge.textContent = data.activeSpeaker;
        }
      }

      const cd = Number(data.countdown || 0);
      if (cd > 0 && !data.isLive) {
        startUserCountdown(cd);
        return;
      } else if (tkLiveCountdownInterval) {
        clearInterval(tkLiveCountdownInterval);
        tkLiveCountdownInterval = null;
        const cdArea = document.getElementById("tkUserCountdownArea");
        if (cdArea) cdArea.style.display = "none";
      }

      if (data.isLive) {
        popup.style.display = "block";
        if (tkVoiceEnabled && !tkIsPlayingQueue && tkVoiceQueue.length > 0) {
          processNextQueueItem();
        }
      } else {
        popup.style.display = "none";
        stopVoicePlayback(true);
      }
    },
    (err) => {
      console.warn("auto-live LIVE_DOC_REF error:", err);
    }
  );

  const q = query(QUEUE_COL_REF, orderBy("createdAt", "desc"), limit(20));
  onSnapshot(
    q,
    handleQueueSnapshot,
    (err) => {
      console.warn("auto-live QUEUE_COL_REF ordered error, fallback:", err);
      if (!tkFallbackUnsub) {
        tkFallbackUnsub = onSnapshot(
          query(QUEUE_COL_REF, limit(20)),
          handleQueueSnapshot,
          (err2) => console.warn("auto-live QUEUE_COL_REF fallback error:", err2)
        );
      }
    }
  );
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initAutoLive);
} else {
  initAutoLive();
}
