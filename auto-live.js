import { initializeApp, getApps } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import {
  getFirestore,
  doc,
  getDoc,
  collection,
  addDoc,
  query,
  where,
  limit,
  getDocs,
  onSnapshot,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";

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
const auth = (window.tkFirebase && window.tkFirebase.auth) ? window.tkFirebase.auth : getAuth(app);
window.tkFirebase = Object.assign({}, window.tkFirebase || {}, { app, db, auth });

const LIVE_DOC_REF = doc(db, "siteStatus", "adminLive");
const QUEUE_COL_REF = collection(db, "liveBroadcastQueue");
const PRIVATE_COMMENTS_REF = collection(db, "livePrivateComments");

const AUTO_VOICE_STORAGE_KEY = "tkAutoLiveVoiceEnabled";
const USER_NAME_CACHE_KEY = "tkUserName";
const USER_PHONE_CACHE_KEY = "tkUserPhone";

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

// লাইভ স্টেট ও অ্যাক্টিভ অডিও ট্র্যাকিং
let tkIsLiveActive = false;
let tkActiveAudioSource = null;
let tkActiveLfo = null;
let tkPlaybackSessionId = 0;
let tkCachedUserProfile = null;
let tkProfileFetchPromise = null;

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

function isPlaceholderName(val) {
  const s = String(val || "").trim();
  return !s || s === "ইউজার" || s === "User" || s === "লোড হচ্ছে..." || s === "---";
}

function persistUserCache(name, phone, uid = "") {
  const cleanName = isPlaceholderName(name) ? "" : String(name).trim();
  const cleanPhone = String(phone || "").trim();
  const cleanUid = String(uid || "").trim();

  if (cleanName || cleanPhone || cleanUid) {
    tkCachedUserProfile = {
      userName: cleanName || (tkCachedUserProfile && tkCachedUserProfile.userName) || "",
      userPhone: cleanPhone || (tkCachedUserProfile && tkCachedUserProfile.userPhone) || "",
      userId: cleanUid || (tkCachedUserProfile && tkCachedUserProfile.userId) || ""
    };
  }

  try {
    if (cleanName) {
      localStorage.setItem(USER_NAME_CACHE_KEY, cleanName);
      window.tkCurrentUserName = cleanName;
      window.tkUserName = cleanName;
    }
    if (cleanPhone) {
      localStorage.setItem(USER_PHONE_CACHE_KEY, cleanPhone);
      window.tkCurrentUserPhone = cleanPhone;
      window.tkUserPhone = cleanPhone;
    }
  } catch (_) {}
}

function normalizePhoneVariants(rawPhone) {
  const digits = String(rawPhone || "").replace(/\D/g, "");
  if (!digits) return [];
  const variants = new Set([String(rawPhone || "").trim(), digits]);
  if (digits.startsWith("880") && digits.length === 13) {
    variants.add("0" + digits.slice(3));
    variants.add("+" + digits);
  } else if (digits.startsWith("0") && digits.length === 11) {
    variants.add("880" + digits.slice(1));
    variants.add("+" + digits.slice(1));
  }
  return Array.from(variants).filter(Boolean);
}

function resolveCurrentUserInfo() {
  let name = String(window.tkCurrentUserName || window.tkUserName || "").trim();
  let phone = String(window.tkCurrentUserPhone || window.tkUserPhone || "").trim();
  let uid = String((tkCachedUserProfile && tkCachedUserProfile.userId) || "").trim();

  if (isPlaceholderName(name)) name = "";

  const domNameEl = document.getElementById("userName");
  const domPhoneEl = document.getElementById("userPhone");
  if (!name && domNameEl && domNameEl.textContent) {
    const t = domNameEl.textContent.trim();
    if (!isPlaceholderName(t)) name = t;
  }
  if (!phone && domPhoneEl && domPhoneEl.textContent) {
    const p = domPhoneEl.textContent.trim();
    if (p && p !== "---") phone = p;
  }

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
        const candidateName = String(obj.name || obj.fullName || obj.userName || obj.displayName || "").trim();
        if (!name && !isPlaceholderName(candidateName)) name = candidateName;
        if (!phone) phone = String(obj.phone || obj.mobile || obj.phoneNumber || obj.userPhone || "").trim();
        if (!uid) uid = String(obj.uid || obj.userId || "").trim();
      } else {
        if (k.toLowerCase().includes("name") && !name && !isPlaceholderName(raw)) name = raw.trim();
        if (k.toLowerCase().includes("phone") && !phone) phone = raw.trim();
      }
    } catch (_) {}
  }

  try {
    const u = auth && auth.currentUser;
    if (u) {
      if (!uid && u.uid) uid = String(u.uid).trim();
      if (!name && u.displayName && !isPlaceholderName(u.displayName)) name = String(u.displayName).trim();
      if (!phone && u.phoneNumber) phone = String(u.phoneNumber).trim();
      if (!phone && u.email && u.email.endsWith("@taskora.app")) {
        phone = u.email.replace("@taskora.app", "").trim();
      }
    }
  } catch (_) {}

  if (!name && tkCachedUserProfile && !isPlaceholderName(tkCachedUserProfile.userName)) {
    name = tkCachedUserProfile.userName;
  }
  if (!phone && tkCachedUserProfile && tkCachedUserProfile.userPhone) {
    phone = tkCachedUserProfile.userPhone;
  }

  if (isPlaceholderName(name)) name = "ইউজার";
  return { userName: name, userPhone: phone, userId: uid };
}

async function fetchUserNameFromFirestore(fallbackPhone = "", authUser = null) {
  if (tkProfileFetchPromise) return tkProfileFetchPromise;

  tkProfileFetchPromise = (async () => {
    try {
      const u = authUser || (auth && auth.currentUser);
      const uid = u && u.uid ? u.uid : (tkCachedUserProfile && tkCachedUserProfile.userId) || "";

      if (uid) {
        const snap = await getDoc(doc(db, "users", uid));
        if (snap.exists()) {
          const d = snap.data() || {};
          const name = String(d.name || d.fullName || d.userName || d.displayName || "").trim();
          const phone = String(d.phone || d.mobile || d.phoneNumber || (u && u.phoneNumber) || fallbackPhone || "").trim();
          if (!isPlaceholderName(name)) {
            persistUserCache(name, phone, uid);
            return { userName: name, userPhone: phone, userId: uid };
          }
        }
      }

      const candidates = normalizePhoneVariants(
        fallbackPhone ||
        (tkCachedUserProfile && tkCachedUserProfile.userPhone) ||
        resolveCurrentUserInfo().userPhone
      );

      for (const field of ["phone", "mobile", "phoneNumber"]) {
        for (const val of candidates) {
          const qSnap = await getDocs(query(collection(db, "users"), where(field, "==", val), limit(1)));
          if (!qSnap.empty) {
            const docSnap = qSnap.docs[0];
            const d = docSnap.data() || {};
            const name = String(d.name || d.fullName || d.userName || d.displayName || "").trim();
            const phone = String(d.phone || d.mobile || d.phoneNumber || val).trim();
            if (!isPlaceholderName(name)) {
              persistUserCache(name, phone, docSnap.id);
              return { userName: name, userPhone: phone, userId: docSnap.id };
            }
          }
        }
      }
    } catch (err) {
      console.warn("auto-live user lookup error:", err);
    } finally {
      tkProfileFetchPromise = null;
    }

    return { userName: "ইউজার", userPhone: fallbackPhone, userId: "" };
  })();

  return tkProfileFetchPromise;
}

function callNativeTtsSpeak(text, gender = "female") {
  if (!tkIsLiveActive || !tkVoiceEnabled) return false;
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

function stopActiveDecodedAudio() {
  if (tkActiveAudioSource) {
    try { tkActiveAudioSource.onended = null; } catch (_) {}
    try { tkActiveAudioSource.stop(); } catch (_) {}
    try { tkActiveAudioSource.disconnect(); } catch (_) {}
    tkActiveAudioSource = null;
  }
  if (tkActiveLfo) {
    try { tkActiveLfo.stop(); } catch (_) {}
    try { tkActiveLfo.disconnect(); } catch (_) {}
    tkActiveLfo = null;
  }
}

function stopVoicePlayback(clearQueue = false) {
  tkPlaybackSessionId += 1;
  if (clearQueue) tkVoiceQueue = [];
  tkIsPlayingQueue = false;
  stopActiveDecodedAudio();
  callNativeTtsStop();
  try {
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  } catch (_) {}
  try {
    document.querySelectorAll("audio, video").forEach((el) => {
      try {
        el.pause();
        el.currentTime = 0;
      } catch (_) {}
    });
  } catch (_) {}
  setVoiceStatusNote("");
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
    if (tkIsLiveActive && !tkIsPlayingQueue && tkVoiceQueue.length > 0) {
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

    let { userName, userPhone, userId } = resolveCurrentUserInfo();
    if (isPlaceholderName(userName)) {
      const fetched = await fetchUserNameFromFirestore(userPhone);
      if (!isPlaceholderName(fetched.userName)) userName = fetched.userName;
      if (!userPhone && fetched.userPhone) userPhone = fetched.userPhone;
      if (!userId && fetched.userId) userId = fetched.userId;
    }

    tkLocalCommentLock = true;
    try {
      await addDoc(PRIVATE_COMMENTS_REF, {
        comment: txt,
        userName: isPlaceholderName(userName) ? "ইউজার" : userName,
        userPhone,
        userId,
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
  const sessionAtStart = tkPlaybackSessionId;
  if (!tkIsLiveActive || !tkVoiceEnabled || !cleanText) {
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
    if (nativeTriggered || !tkIsLiveActive || sessionAtStart !== tkPlaybackSessionId) return;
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
      if (!tkIsLiveActive || sessionAtStart !== tkPlaybackSessionId) {
        try { window.speechSynthesis.cancel(); } catch (_) {}
        finishOnce();
        return;
      }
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
  const sessionAtStart = tkPlaybackSessionId;
  if (!tkIsLiveActive || !tkVoiceEnabled || !audioSrc) {
    if (onComplete) onComplete();
    return;
  }
  const ctx = ensureAudioContext();
  if (!ctx) {
    if (onComplete) onComplete();
    return;
  }

  try {
    if (ctx.state === "suspended") {
      await ctx.resume().catch(() => {});
    }
    const res = await fetch(audioSrc, { cache: "no-store" });
    const arrBuf = await res.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arrBuf);

    if (!tkIsLiveActive || !tkVoiceEnabled || sessionAtStart !== tkPlaybackSessionId) {
      if (onComplete) onComplete();
      return;
    }

    stopActiveDecodedAudio();

    const srcNode = ctx.createBufferSource();
    srcNode.buffer = decoded;
    srcNode.playbackRate.value = gender === "male" ? 0.90 : 1.08;

    const highpass = ctx.createBiquadFilter();
    highpass.type = "highpass";
    highpass.frequency.value = 160;

    const bodyFilter = ctx.createBiquadFilter();
    bodyFilter.type = "peaking";
    bodyFilter.frequency.value = gender === "male" ? 1100 : 1650;
    bodyFilter.Q.value = 0.85;
    bodyFilter.gain.value = 3.5;

    const airShelf = ctx.createBiquadFilter();
    airShelf.type = "highshelf";
    airShelf.frequency.value = 2600;
    airShelf.gain.value = 2.0;

    const tremoloGain = ctx.createGain();
    tremoloGain.gain.value = 0.92;

    const lfo = ctx.createOscillator();
    lfo.type = "sine";
    lfo.frequency.value = gender === "male" ? 18 : 24;

    const lfoDepth = ctx.createGain();
    lfoDepth.gain.value = 0.06;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -18;
    compressor.knee.value = 20;
    compressor.ratio.value = 3;
    compressor.attack.value = 0.008;
    compressor.release.value = 0.2;

    lfo.connect(lfoDepth);
    lfoDepth.connect(tremoloGain.gain);

    srcNode.connect(highpass);
    highpass.connect(bodyFilter);
    bodyFilter.connect(airShelf);
    airShelf.connect(tremoloGain);
    tremoloGain.connect(compressor);
    compressor.connect(ctx.destination);

    tkActiveAudioSource = srcNode;
    tkActiveLfo = lfo;

    setVoiceStatusNote("🤖 রোবটিক রেকর্ড ভয়েস চলছে...");
    lfo.start();
    srcNode.start();

    srcNode.onended = () => {
      stopActiveDecodedAudio();
      setVoiceStatusNote("");
      if (onComplete) onComplete();
    };
  } catch (err) {
    console.warn("auto-live audio decode/play error:", err);
    stopActiveDecodedAudio();
    setVoiceStatusNote("");
    if (onComplete) onComplete();
  }
}

function processNextQueueItem() {
  if (!tkIsLiveActive || !tkVoiceEnabled || tkIsPlayingQueue || tkVoiceQueue.length === 0) return;
  tkIsPlayingQueue = true;

  const popup = getOrCreateLivePopup();
  popup.style.display = "block";

  const nextItem = tkVoiceQueue.shift();
  const speakerName = nextItem.senderRole === "admin2" ? "অ্যাডমিন ২" : "অ্যাডমিন ১";
  const badge = document.getElementById("tkUserLiveSpeakerBadge");
  if (badge) badge.textContent = speakerName;

  const sessionAtStart = tkPlaybackSessionId;
  const done = () => {
    tkIsPlayingQueue = false;
    if (tkIsLiveActive && tkVoiceEnabled && sessionAtStart === tkPlaybackSessionId) {
      processNextQueueItem();
    }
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
  if (!tkIsLiveActive) return;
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
    if (!tkIsLiveActive) return;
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

  // শুরুতেই ক্যাশ থেকে প্রোফাইল তুলে রাখা
  const initialInfo = resolveCurrentUserInfo();
  if (!isPlaceholderName(initialInfo.userName) || initialInfo.userPhone) {
    persistUserCache(
      isPlaceholderName(initialInfo.userName) ? "" : initialInfo.userName,
      initialInfo.userPhone,
      initialInfo.userId
    );
  }

  onAuthStateChanged(auth, (user) => {
    if (!user) {
      tkCachedUserProfile = null;
      return;
    }
    const fallbackPhone =
      user.phoneNumber ||
      (user.email && user.email.endsWith("@taskora.app")
        ? user.email.replace("@taskora.app", "").trim()
        : "");
    persistUserCache(user.displayName || "", fallbackPhone, user.uid);
    fetchUserNameFromFirestore(fallbackPhone, user);
  });

  const handleExternalLiveStop = () => {
    tkIsLiveActive = false;
    stopVoicePlayback(true);
    const popup = document.getElementById("tkUserLivePopup");
    if (popup) popup.style.display = "none";
  };
  window.addEventListener("taskora:adminLiveStop", handleExternalLiveStop);
  window.addEventListener("taskora:adminLiveSync", (e) => {
    if (e && e.detail && e.detail.isLive === false) {
      handleExternalLiveStop();
    }
  });
  window.__TK_STOP_LIVE__ = handleExternalLiveStop;

  if ("speechSynthesis" in window && typeof window.speechSynthesis.getVoices === "function") {
    try { window.speechSynthesis.getVoices(); } catch (_) {}
    window.speechSynthesis.onvoiceschanged = () => {
      try { window.speechSynthesis.getVoices(); } catch (_) {}
    };
  }

  const unlockOnce = () => {
    if (tkVoiceEnabled && tkIsLiveActive) ensureAudioContext();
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
        tkIsLiveActive = false;
        stopVoicePlayback(true);
        startUserCountdown(cd);
        return;
      } else if (tkLiveCountdownInterval) {
        clearInterval(tkLiveCountdownInterval);
        tkLiveCountdownInterval = null;
        const cdArea = document.getElementById("tkUserCountdownArea");
        if (cdArea) cdArea.style.display = "none";
      }

      if (data.isLive) {
        tkIsLiveActive = true;
        popup.style.display = "block";
        if (tkVoiceEnabled && !tkIsPlayingQueue && tkVoiceQueue.length > 0) {
          processNextQueueItem();
        }
      } else {
        tkIsLiveActive = false;
        popup.style.display = "none";
        stopVoicePlayback(true);
      }
    },
    (err) => {
      console.warn("auto-live LIVE_DOC_REF error:", err);
    }
  );

  const q = query(QUEUE_COL_REF, limit(20));
  onSnapshot(
    q,
    handleQueueSnapshot,
    (err) => {
      console.warn("auto-live QUEUE_COL_REF error:", err);
    }
  );
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initAutoLive);
} else {
  initAutoLive();
}

