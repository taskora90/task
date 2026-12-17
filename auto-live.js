// auto-live.js — অ্যাপ বা ওয়েবসাইটের সব পেজে যুক্ত করার কমন ফাইল
(function () {
  function createLivePopupDOM() {
    if (document.getElementById("taskora-auto-live-popup")) return;

    const style = document.createElement("style");
    style.id = "taskora-auto-live-style";
    style.textContent = `
      #taskora-auto-live-popup {
        display: none;
        position: fixed;
        bottom: 16px;
        left: 16px;
        right: 16px;
        max-width: 420px;
        margin: 0 auto;
        background: #3b4252;
        color: #f8fafc;
        border: 1px solid #4c566a;
        border-radius: 12px;
        padding: 14px;
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.45);
        z-index: 999999;
        font-family: system-ui, -apple-system, sans-serif;
      }
      #taskora-live-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-bottom: 8px;
        font-size: 13px;
        font-weight: 700;
      }
      #taskora-live-badge {
        background: #dc2626;
        color: #fff;
        padding: 2px 8px;
        border-radius: 999px;
        font-size: 11px;
      }
      #taskora-countdown-box {
        background: #2e3440;
        padding: 10px;
        border-radius: 8px;
        margin-bottom: 10px;
        font-size: 13px;
      }
      #taskora-countdown-timer {
        font-size: 18px;
        font-weight: 800;
        color: #fb923c;
        margin-top: 4px;
      }
      #taskora-live-message-box {
        background: #2e3440;
        padding: 10px;
        border-radius: 8px;
        font-size: 14px;
        line-height: 1.45;
        margin-bottom: 8px;
      }
      #taskora-unmute-btn {
        display: none;
        width: 100%;
        padding: 8px;
        border: none;
        border-radius: 8px;
        background: #16a34a;
        color: #fff;
        font-weight: 700;
        cursor: pointer;
        margin-bottom: 8px;
      }
      #taskora-private-comment-box {
        display: none;
        border-top: 1px solid #4c566a;
        padding-top: 10px;
        margin-top: 8px;
      }
      #taskora-comment-input {
        width: 100%;
        box-sizing: border-box;
        padding: 8px;
        border-radius: 8px;
        border: 1px solid #4c566a;
        background: #2e3440;
        color: #fff;
        font-size: 13px;
        margin-bottom: 6px;
      }
      #taskora-comment-send-btn {
        width: 100%;
        padding: 8px;
        border: none;
        border-radius: 8px;
        background: #ea580c;
        color: #fff;
        font-weight: 700;
        cursor: pointer;
        font-size: 13px;
      }
      #taskora-comment-status {
        font-size: 12px;
        margin-top: 6px;
        color: #86efac;
        min-height: 16px;
      }
    `;
    document.head.appendChild(style);

    const popup = document.createElement("div");
    popup.id = "taskora-auto-live-popup";
    popup.innerHTML = `
      <div id="taskora-live-header">
        <span id="taskora-live-source-label">অ্যাডমিন লাইভ</span>
        <span id="taskora-live-badge">● LIVE</span>
      </div>

      <div id="taskora-countdown-box">
        <div id="taskora-prelive-msg">লাইভ শুরু হতে যাচ্ছে...</div>
        <div id="taskora-countdown-timer">00 সেকেন্ড</div>
      </div>

      <div id="taskora-live-active-wrap" style="display:none;">
        <div id="taskora-live-message-box">লাইভ চলছে...</div>
        <button type="button" id="taskora-unmute-btn">🔊 কথা শুনতে ট্যাপ করুন</button>
      </div>

      <div id="taskora-private-comment-box">
        <input type="text" id="taskora-comment-input" placeholder="শুধু আপনার কমেন্ট লিখুন..." />
        <button type="button" id="taskora-comment-send-btn">কমেন্ট পাঠান</button>
        <div id="taskora-comment-status"></div>
      </div>
    `;
    document.body.appendChild(popup);
  }

  function speakRoboticVoice(text, gender) {
    if (!("speechSynthesis" in window) || !text) return;
    window.speechSynthesis.cancel();

    const utter = new SpeechSynthesisUtterance(text);
    const voices = window.speechSynthesis.getVoices() || [];
    const langPool = voices.filter(
      (v) => v.lang && (v.lang.toLowerCase().includes("bn") || v.lang.toLowerCase().includes("en"))
    );

    if (gender === "female") {
      utter.voice =
        langPool.find((v) => /female|woman|zira|samantha|lekha|priya|google.*female/i.test(v.name)) ||
        langPool[0] ||
        null;
      utter.pitch = 1.25;
      utter.rate = 0.96;
    } else {
      utter.voice =
        langPool.find((v) => /male|man|david|mark|rishi|google uk english male/i.test(v.name)) ||
        langPool[0] ||
        null;
      utter.pitch = 0.78;
      utter.rate = 0.94;
    }

    window.speechSynthesis.speak(utter);
  }

  // ইউজার পেজে চালু করার ফাংশন
  // userInfo = { name: "...", phone: "..." } (লগইন ইউজারের তথ্য)
  window.startTaskoraAutoLive = function (db, firestoreFns, userInfo) {
    createLivePopupDOM();

    const { doc, onSnapshot, collection, addDoc } = firestoreFns;
    const popup = document.getElementById("taskora-auto-live-popup");
    const sourceLabel = document.getElementById("taskora-live-source-label");
    const countdownBox = document.getElementById("taskora-countdown-box");
    const preliveMsgEl = document.getElementById("taskora-prelive-msg");
    const timerEl = document.getElementById("taskora-countdown-timer");
    const activeWrap = document.getElementById("taskora-live-active-wrap");
    const msgBox = document.getElementById("taskora-live-message-box");
    const unmuteBtn = document.getElementById("taskora-unmute-btn");
    const commentBox = document.getElementById("taskora-private-comment-box");
    const commentInput = document.getElementById("taskora-comment-input");
    const commentSendBtn = document.getElementById("taskora-comment-send-btn");
    const commentStatus = document.getElementById("taskora-comment-status");

    let intervalId = null;
    let lastVoiceKey = null;

    function stopCountdownTimer() {
      if (intervalId) {
        clearInterval(intervalId);
        intervalId = null;
      }
    }

    function triggerLiveVoiceAndView(data) {
      countdownBox.style.display = "none";
      activeWrap.style.display = "block";

      const isLive2Active = Boolean(data.live2MicOn && data.live2Message);
      const activeText = isLive2Active ? data.live2Message : data.message || "অ্যাডমিন লাইভে আছেন...";
      const activeGender = isLive2Active ? data.live2Gender || "male" : data.voiceGender || "male";
      const voiceKey = `${data.liveId || ""}_${isLive2Active ? "L2_" + (data.live2VoiceId || "") : "L1"}_${activeText}`;

      sourceLabel.textContent = isLive2Active ? "অ্যাডমিন লাইভ (Live 2 কানেক্টেড)" : "অ্যাডমিন লাইভ";
      msgBox.textContent = activeText;

      if (activeText && voiceKey !== lastVoiceKey) {
        lastVoiceKey = voiceKey;
        try {
          speakRoboticVoice(activeText, activeGender);
        } catch (err) {}

        unmuteBtn.style.display = "block";
        unmuteBtn.onclick = function () {
          speakRoboticVoice(activeText, activeGender);
          unmuteBtn.style.display = "none";
        };
      }
    }

    onSnapshot(doc(db, "siteStatus", "adminLive"), function (snap) {
      stopCountdownTimer();

      if (!snap.exists()) {
        popup.style.display = "none";
        return;
      }

      const data = snap.data();
      if (!data.isLive) {
        popup.style.display = "none";
        activeWrap.style.display = "none";
        countdownBox.style.display = "none";
        lastVoiceKey = null;
        if ("speechSynthesis" in window) window.speechSynthesis.cancel();
        return;
      }

      popup.style.display = "block";
      commentBox.style.display = data.allowComments ? "block" : "none";
      preliveMsgEl.textContent = data.preLiveMessage || "লাইভ শুরু হতে যাচ্ছে...";

      const startAt = Number(data.startAt || Date.now());
      if (Date.now() >= startAt) {
        timerEl.textContent = "00 সেকেন্ড";
        triggerLiveVoiceAndView(data);
        return;
      }

      countdownBox.style.display = "block";
      activeWrap.style.display = "none";

      function updateTimer() {
        const leftSec = Math.max(0, Math.ceil((startAt - Date.now()) / 1000));
        timerEl.textContent = String(leftSec).padStart(2, "0") + " সেকেন্ড";

        if (leftSec <= 0) {
          stopCountdownTimer();
          triggerLiveVoiceAndView(data);
        }
      }

      updateTimer();
      intervalId = setInterval(updateTimer, 500);
    });

    commentSendBtn.onclick = async function () {
      const text = commentInput.value.trim();
      if (!text) {
        commentStatus.style.color = "#fca5a5";
        commentStatus.textContent = "আগে কমেন্ট লিখুন।";
        return;
      }

      const currentUser =
        userInfo ||
        window.currentUser ||
        window.loggedInUser || {
          name: "User",
          phone: ""
        };

      await addDoc(collection(db, "livePrivateComments"), {
        userName: currentUser.name || currentUser.displayName || "User",
        userPhone: currentUser.phone || currentUser.phoneNumber || "",
        comment: text,
        createdAt: Date.now()
      });

      commentInput.value = "";
      commentStatus.style.color = "#86efac";
      commentStatus.textContent = "আপনার কমেন্ট পাঠানো হয়েছে (শুধু অ্যাডমিন দেখবে)।";
    };
  };
})();
