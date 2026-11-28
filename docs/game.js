"use strict";

(() => {
  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d", { alpha: false });
  const $ = id => document.getElementById(id);
  const refs = {
    hud: $("hud"), overlay: $("overlay"), menu: $("menuScreen"), pauseMenu: $("pauseScreen"),
    coins: $("coins"), score: $("score"), missionTitle: $("missionTitle"),
    missionSubtitle: $("missionSubtitle"), missionTimer: $("missionTimer"),
    direction: $("direction"), distance: $("distance"), toast: $("toast"),
    speedLabel: $("speedLabel"), levelProgress: $("levelProgress"),
    powerButton: $("powerButton"), powerName: $("powerName"),
    powerHelp: $("powerHelp"), powerPanel: $("powerPanel"),
    levelFill: $("levelFill"), levelFlash: $("levelFlash"),
    lives: $("lives"), overScreen: $("gameOverScreen"),
    endScore: $("endScore"), endBest: $("endBest")
  };

  const ROAD_SPACING = 190;
  const ROAD_WIDTH = 108; // Wide enough for two lanes and passing traffic.
  const TRAFFIC_COUNT = 14;
  const DELIVERIES_PER_LEVEL = 3;
  // One randomly selected power is granted at the start of every level.
  const POWERS = [
    {id:"shield", icon:"🛡️", name:"SHIELD", duration:12, detail:"No health lost on impact for 12s"},
    {id:"turbo", icon:"⚡", name:"TURBO", duration:10, detail:"Race at high speed for 10s"},
    {id:"freeze", icon:"❄️", name:"TIME FREEZE", duration:12, detail:"Freeze traffic and delivery timer for 12s"},
    {id:"magnet", icon:"🧲", name:"CHICKEN MAGNET", duration:16, detail:"Pick up & deliver from farther away"},
    {id:"double", icon:"💰", name:"DOUBLE COINS", duration:30, detail:"Earn twice the coins for 30s"},
    {id:"heal", icon:"❤️", name:"EXTRA HEART", duration:0, detail:"Restore one missing life instantly"}
  ];
  const SAVE_KEY = "chickenTaxiAndroidPrototype_v1";
  let w = 375, h = 750, pixelRatio = 1, lastFrame = 0, hudClock = 0, toastTime = 0;
  let soundContext = null;
  let levelFlashTimer = 0;
  let saved = { coins: 0, upgrade: 0, best: 0 };

  try {
    const raw = JSON.parse(localStorage.getItem(SAVE_KEY) || "{}");
    saved.coins = Math.max(0, Number(raw.coins) || 0);
    saved.upgrade = Math.max(0, Math.min(10, Number(raw.upgrade) || 0));
    saved.best = Math.max(0, Number(raw.best) || 0);
  } catch (err) {
    // Offline storage is optional; the game remains playable without it.
  }

  const car = { x: 0, y: 0, angle: 0, speed: 0 };
  const input = { left: false, right: false, brake: false };
  const game = {
    mode: "menu", phase: "pickup", goal: { x: ROAD_SPACING, y: 0 },
    jobs: 0, score: 0, time: 0, totalTime: 0, mission: "PICK UP THE CHICKEN",
    coins: saved.coins, upgrade: saved.upgrade, best: saved.best,
    lives: 3, invincible: 0, hits: 0, level: 1,
    powerId: "", powerReady: false, powerActive: "", powerTime: 0,
    previousPower: ""
  };
  const destinations = ["VIP CHICKEN", "EGG EXPRESS", "SEED RUN", "THE GOLDEN HEN", "FEATHER FAST"];
  const traffic = [];
  const trafficColors = ["#64c0f4", "#fa6b6b", "#e5e6ee", "#a991ef", "#63d5aa", "#fbbf72"];
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const rand = (min, max) => Math.random() * (max - min) + min;
  const tint = (n, a, b) => Math.sin(n * a + b) * 43758.5453 % 1;

  function random01(ix, iy, seed = 0) {
    const n = Math.sin(ix * 127.1 + iy * 311.7 + seed * 78.23) * 43758.5453;
    return n - Math.floor(n);
  }

  function resize() {
    w = Math.max(260, window.innerWidth);
    h = Math.max(360, window.innerHeight);
    pixelRatio = Math.min(2.2, window.devicePixelRatio || 1);
    canvas.width = Math.round(w * pixelRatio);
    canvas.height = Math.round(h * pixelRatio);
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  }
  window.addEventListener("resize", resize);
  resize();

  function saveProgress() {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify({
        coins: game.coins, upgrade: saved.upgrade, best: game.best
      }));
    } catch (err) { /* best-effort persistence */ }
  }

  function roundRect(x, y, width, height, radius, color) {
    const r = Math.max(0, Math.min(radius, width / 2, height / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + width - r, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + r);
    ctx.lineTo(x + width, y + height - r);
    ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
    ctx.lineTo(x + r, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  function beep(frequency = 590) {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      soundContext = soundContext || new AudioCtx();
      if (soundContext.state === "suspended") soundContext.resume();
      const oscillator = soundContext.createOscillator();
      const gain = soundContext.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(.12, soundContext.currentTime);
      gain.gain.exponentialRampToValueAtTime(.001, soundContext.currentTime + .14);
      oscillator.connect(gain);
      gain.connect(soundContext.destination);
      oscillator.start();
      oscillator.stop(soundContext.currentTime + .15);
    } catch (err) { /* Sound is optional */ }
  }

  function showToast(message, seconds = 2) {
    refs.toast.textContent = message;
    toastTime = seconds;
  }

  function randomGoal(minBlocks = 2, maxBlocks = 4) {
    const ox = Math.round(car.x / ROAD_SPACING);
    const oy = Math.round(car.y / ROAD_SPACING);
    for (let i = 0; i < 40; i++) {
      const dx = Math.round(rand(-maxBlocks, maxBlocks));
      const dy = Math.round(rand(-maxBlocks, maxBlocks));
      if (Math.hypot(dx, dy) < minBlocks) continue;
      return { x: (ox + dx) * ROAD_SPACING, y: (oy + dy) * ROAD_SPACING };
    }
    return { x: (ox + 2) * ROAD_SPACING, y: oy * ROAD_SPACING };
  }

  function nextPickup() {
    game.phase = "pickup";
    game.goal = randomGoal(1.5, 2.8);
    game.mission = "PICK UP THE CHICKEN";
    game.time = 0;
    updateHud();
  }

  function pickUp() {
    game.phase = "delivery";
    game.goal = randomGoal(2, 3.8);
    game.mission = destinations[Math.floor(rand(0, destinations.length))];
    game.totalTime = Math.max(22, Math.ceil(dist(car, game.goal) / 80 + 18 - Math.min(game.jobs, 12) * .25 - Math.min(7, (game.level - 1) * 1.25)));
    game.time = game.totalTime;
    showToast("🐔 CHICKEN ON BOARD!");
    beep(730);
    if (navigator.vibrate) navigator.vibrate(35);
    updateHud();
  }

  function completed() {
    game.phase = "pickup";
    game.jobs++;
    const bonus = Math.max(0, Math.ceil(game.time));
    const baseReward = 15 + Math.min(20, Math.floor(game.jobs / 3) * 2);
    const reward = baseReward * (game.powerActive === "double" ? 2 : 1);
    game.score += 100 + bonus * 3;
    game.coins += reward;
    if (game.score > game.best) game.best = game.score;
    saveProgress();
    const levelUp = game.jobs % DELIVERIES_PER_LEVEL === 0;
    if (levelUp) advanceLevel();
    else showToast("DELIVERED! +" + reward + " 🪙", 2.7);
    beep(levelUp ? 1240 : 1080);
    if (navigator.vibrate) navigator.vibrate([40, 45, 80]);
    nextPickup();
  }

  function advanceLevel() {
    // Seamless progression: no tap, menu, or manual purchase required.
    game.level++;
    game.upgrade = Math.min(10, saved.upgrade + game.level - 1);
    spawnTraffic(); // More vehicles + higher vehicle speeds at each level.
    grantRandomPower();
    updateHud();
  }

  function currentPower() {
    return POWERS.find(power => power.id === game.powerId);
  }

  function grantRandomPower() {
    // Do not repeat the previous reward and only offer healing when injured.
    const choices = POWERS.filter(power =>
      power.id !== game.previousPower && (power.id !== "heal" || game.lives < 3));
    const available = choices.length ? choices : POWERS.filter(power => power.id !== "heal");
    const power = available[Math.floor(Math.random() * available.length)];
    game.powerId = power.id;
    game.previousPower = power.id;
    game.powerReady = true;
    game.powerActive = "";
    game.powerTime = 0;
    levelFlashTimer = 2.8;
    refs.levelFlash.textContent = "LEVEL " + game.level + "!\n" + power.icon + " " + power.name + " UNLOCKED";
    refs.levelFlash.classList.remove("hidden");
    refs.toast.textContent = "";
    toastTime = 0;
    updateHud();
  }

  function activatePower() {
    if (game.mode !== "playing" || !game.powerReady) return;
    const power = currentPower();
    if (!power) return;
    game.powerReady = false;
    if (power.id === "heal") {
      game.lives = Math.min(3, game.lives + 1);
      game.invincible = Math.max(game.invincible, 1.3);
      showToast("❤️ +1 LIFE RESTORED!", 2.1);
    } else {
      game.powerActive = power.id;
      game.powerTime = power.duration;
      showToast(power.icon + " " + power.name + " ACTIVATED!", 2.1);
    }
    beep(890);
    if (navigator.vibrate) navigator.vibrate(45);
    updateHud();
  }

  function powerTick(dt) {
    if (!game.powerActive) return;
    game.powerTime = Math.max(0, game.powerTime - dt);
    if (game.powerTime <= 0) {
      game.powerActive = "";
      game.powerTime = 0;
      showToast("SUPERPOWER FINISHED", 1.1);
    }
  }

  function failed() {
    showToast("TIME UP! TRY THE NEXT RIDE", 2.8);
    nextPickup();
  }

  function updateHud() {
    refs.coins.textContent = String(game.coins);
    refs.lives.textContent = "♥".repeat(game.lives) + "♡".repeat(3 - game.lives);
    refs.score.textContent = String(game.score);
    refs.missionTitle.textContent = game.mission;
    refs.missionSubtitle.textContent =
      game.phase === "pickup" ? "Reach the yellow chicken 🐔" : "Deliver your passenger to green!";
    refs.missionTimer.textContent = game.phase === "delivery" ? Math.ceil(game.time) + "s" : "";
    refs.speedLabel.textContent = "LEVEL " + game.level;
    const progress = game.jobs % DELIVERIES_PER_LEVEL;
    refs.levelProgress.textContent = progress + " / " + DELIVERIES_PER_LEVEL + " RIDES";
    refs.levelFill.style.width = (progress / DELIVERIES_PER_LEVEL * 100) + "%";
    const power = currentPower();
    refs.powerName.textContent = power ? power.icon + " " + power.name : "🎁 POWER REWARD";
    refs.powerHelp.textContent = game.powerReady ? "1 use this level · tap to activate" :
      game.powerActive ? power.detail : "Next random power at next level";
    refs.powerButton.textContent = game.powerReady ? "ACTIVATE" :
      game.powerActive ? Math.ceil(game.powerTime) + "s LEFT" : "USED";
    refs.powerButton.disabled = !game.powerReady;
    refs.powerPanel.classList.toggle("power-active", Boolean(game.powerActive));
    refs.distance.textContent = Math.round(dist(car, game.goal)) + "m";
    const dx = game.goal.x - car.x, dy = game.goal.y - car.y;
    refs.direction.style.transform = "rotate(" + (Math.atan2(dx, -dy) * 180 / Math.PI) + "deg)";
    refs.direction.style.color = game.phase === "pickup" ? "#ffdc45" : "#5af5c2";
  }

  function setMode(mode) {
    game.mode = mode;
    refs.overlay.classList.toggle("hidden", mode === "playing");
    refs.hud.classList.toggle("hidden", mode !== "playing");
    refs.menu.classList.toggle("hidden", mode !== "menu");
    refs.pauseMenu.classList.toggle("hidden", mode !== "paused");
    refs.overScreen.classList.toggle("hidden", mode !== "gameover");
    Object.keys(input).forEach(k => input[k] = false);
    document.querySelectorAll(".drive").forEach(b => b.classList.remove("pressed"));
  }

  function play() {
    car.x = 0; car.y = 0; car.angle = 0; car.speed = 0;
    game.score = 0; game.jobs = 0; game.level = 1;
    game.upgrade = saved.upgrade;
    game.lives = 3; game.invincible = 0; game.hits = 0;
    levelFlashTimer = 0;
    refs.levelFlash.classList.add("hidden");
    game.previousPower = "";
    game.powerReady = false;
    game.powerActive = "";
    game.powerTime = 0;
    spawnTraffic();
    game.phase = "pickup";
    nextPickup();
    setMode("playing");
    grantRandomPower();
    beep(660);
  }

  function pause() {
    if (game.mode === "playing") setMode("paused");
  }

  function resume() {
    if (game.mode === "paused") {
      setMode("playing");
      lastFrame = performance.now();
    }
  }

  function attachHold(id, key) {
    const node = $(id);
    const end = event => {
      event.preventDefault();
      input[key] = false;
      node.classList.remove("pressed");
      try { node.releasePointerCapture(event.pointerId); } catch (err) {}
    };
    node.addEventListener("pointerdown", event => {
      event.preventDefault();
      input[key] = true;
      node.classList.add("pressed");
      try { node.setPointerCapture(event.pointerId); } catch (err) {}
    });
    node.addEventListener("pointerup", end);
    node.addEventListener("pointercancel", end);
    node.addEventListener("lostpointercapture", () => {
      input[key] = false;
      node.classList.remove("pressed");
    });
  }
  attachHold("left", "left");
  attachHold("right", "right");
  attachHold("brake", "brake");

  $("play").addEventListener("click", play);
  $("pause").addEventListener("click", pause);
  $("resume").addEventListener("click", resume);
  $("restart").addEventListener("click", play);
  $("home").addEventListener("click", () => setMode("menu"));
  $("tryAgain").addEventListener("click", play);
  $("powerButton").addEventListener("click", activatePower);
  $("gameOverHome").addEventListener("click", () => setMode("menu"));

  const keyMap = {
    ArrowLeft: "left", KeyA: "left",
    ArrowRight: "right", KeyD: "right",
    Space: "brake", ArrowDown: "brake", KeyS: "brake"
  };
  window.addEventListener("keydown", event => {
    const k = keyMap[event.code];
    if (k) { event.preventDefault(); input[k] = true; }
    if (event.code === "Escape") { event.preventDefault(); game.mode === "playing" ? pause() : resume(); }
    if (event.code === "KeyF") { event.preventDefault(); activatePower(); }
    if (event.code === "Enter" && game.mode === "menu") play();
  });
  window.addEventListener("keyup", event => {
    const k = keyMap[event.code];
    if (k) { event.preventDefault(); input[k] = false; }
  });
  window.addEventListener("blur", pause);
  document.addEventListener("visibilitychange", () => { if (document.hidden) pause(); });
  window.chickenTaxiBack = function () {
    if (game.mode === "playing") pause();
    else if (game.mode === "paused") resume();
  };
  window.chickenTaxiPause = pause;


  // Traffic follows the horizontal and vertical roads on separate lanes.
  // Vehicles recycle around the taxi instead of growing without bound.
  function placeTraffic(vehicle) {
    const cx = Math.round(car.x / ROAD_SPACING);
    const cy = Math.round(car.y / ROAD_SPACING);
    const lane = (vehicle.lane === 0 ? -.24 : .24) * ROAD_WIDTH;
    if (vehicle.horizontal) {
      vehicle.x = car.x + rand(-ROAD_SPACING * 3.5, ROAD_SPACING * 3.5);
      vehicle.y = (cy + Math.floor(rand(-3, 4))) * ROAD_SPACING + lane;
    } else {
      vehicle.x = (cx + Math.floor(rand(-3, 4))) * ROAD_SPACING + lane;
      vehicle.y = car.y + rand(-ROAD_SPACING * 4, ROAD_SPACING * 4);
    }
    if (dist(vehicle, car) < 145) {
      if (vehicle.horizontal) vehicle.x += 260 * vehicle.dir;
      else vehicle.y += 260 * vehicle.dir;
    }
  }

  function spawnTraffic() {
    traffic.length = 0;
    const vehicles = Math.min(28, TRAFFIC_COUNT + (game.level - 1) * 3);
    for (let i = 0; i < vehicles; i++) {
      const vehicle = {
        horizontal: i % 2 === 0,
        lane: i % 4 < 2 ? 0 : 1,
        dir: i % 4 === 0 || i % 4 === 3 ? -1 : 1,
        speed: rand(65, 93) + Math.min(28, (game.level - 1) * 6),
        color: trafficColors[i % trafficColors.length],
        x: 0, y: 0
      };
      placeTraffic(vehicle);
      traffic.push(vehicle);
    }
  }

  function updateTraffic(dt) {
    if (game.powerActive === "freeze") return;
    for (const vehicle of traffic) {
      if (vehicle.horizontal) vehicle.x += vehicle.dir * vehicle.speed * dt;
      else vehicle.y += vehicle.dir * vehicle.speed * dt;
      if (dist(vehicle, car) > ROAD_SPACING * 4.7) placeTraffic(vehicle);
    }
  }

  // Every city block has a physical building footprint.
  // Building rectangle values are identical to those used by drawWorld().
  function insideBuilding(x, y, radius = 13) {
    const gx = Math.floor(x / ROAD_SPACING);
    const gy = Math.floor(y / ROAD_SPACING);
    const block = ROAD_SPACING - ROAD_WIDTH - 10;
    const size = block - 14;
    for (let ix = gx - 1; ix <= gx + 1; ix++) {
      for (let iy = gy - 1; iy <= gy + 1; iy++) {
        const bx = ix * ROAD_SPACING + ROAD_WIDTH / 2 + 12;
        const by = iy * ROAD_SPACING + ROAD_WIDTH / 2 + 12;
        const dx = x - clamp(x, bx, bx + size);
        const dy = y - clamp(y, by, by + size);
        if (dx * dx + dy * dy < radius * radius) return true;
      }
    }
    return false;
  }

  // Cones and roadwork barrels are consistent between frames and replays.
  function obstacleAt(ix, iy) {
    const seed = random01(ix, iy, 71);
    if (seed < Math.max(.50, .75 - (game.level - 1) * .027)) return null;
    const vertical = random01(ix, iy, 72) > .5;
    const lane = (random01(ix, iy, 73) > .5 ? 1 : -1) * ROAD_WIDTH * .23;
    const x = vertical ? ix * ROAD_SPACING + lane : (ix + .55) * ROAD_SPACING;
    const y = vertical ? (iy + .55) * ROAD_SPACING : iy * ROAD_SPACING + lane;
    // Never place a roadwork obstacle directly on the first starting area.
    if (Math.hypot(x, y) < 145) return null;
    const type = seed > .91 ? "barrier" : seed > .79 ? "barrel" : "cone";
    return { x, y, type, radius: type === "barrier" ? 22 : 16 };
  }

  function hitObstacle(x, y, radius) {
    const gx = Math.floor(x / ROAD_SPACING), gy = Math.floor(y / ROAD_SPACING);
    for (let ix = gx - 1; ix <= gx + 1; ix++) {
      for (let iy = gy - 1; iy <= gy + 1; iy++) {
        const ob = obstacleAt(ix, iy);
        if (ob && Math.hypot(x - ob.x, y - ob.y) < radius + ob.radius)
          return ob.type.toUpperCase();
      }
    }
    return "";
  }

  function getCollision() {
    // Three hit circles approximate the taxi's elongated shape.
    for (const offset of [-20, 0, 20]) {
      const x = car.x + Math.sin(car.angle) * offset;
      const y = car.y - Math.cos(car.angle) * offset;
      if (insideBuilding(x, y, 13)) return "BUILDING";
      const obstacle = hitObstacle(x, y, 12);
      if (obstacle) return obstacle;
      for (const vehicle of traffic) {
        if (Math.hypot(x - vehicle.x, y - vehicle.y) < 27) return "TRAFFIC";
      }
    }
    return "";
  }

  function crash(kind) {
    if (game.mode !== "playing") return;
    if (game.powerActive === "shield") return; // Wall remains solid, but no heart is lost.
    if (game.invincible > 0) return;
    game.lives = Math.max(0, game.lives - 1);
    game.hits++;
    game.score = Math.max(0, game.score - 35);
    game.invincible = 1.65;
    beep(195);
    if (navigator.vibrate) navigator.vibrate([80, 60, 80]);
    showToast("💥 " + kind + " HIT! -1 ♥", 1.5);
    if (game.lives <= 0) {
      if (game.score > game.best) game.best = game.score;
      saveProgress();
      refs.endScore.textContent = String(game.score);
      refs.endBest.textContent = String(game.best);
      setMode("gameover");
    }
    updateHud();
  }

  function drawObstacle(ob) {
    ctx.save();
    ctx.translate(ob.x, ob.y);
    if (ob.type === "cone") {
      ctx.fillStyle = "#f5f4eb";
      ctx.beginPath(); ctx.ellipse(0, 5, 15, 8, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#f18b35";
      ctx.beginPath(); ctx.moveTo(0, -19); ctx.lineTo(-11, 8); ctx.lineTo(11, 8); ctx.closePath(); ctx.fill();
      roundRect(-8, -1, 16, 4, 1, "#fff8df");
    } else if (ob.type === "barrel") {
      roundRect(-14, -15, 28, 30, 7, "#c45727");
      roundRect(-14, -7, 28, 6, 2, "#ffe097");
      roundRect(-14, 6, 28, 6, 2, "#ffe097");
    } else {
      roundRect(-25, -11, 50, 22, 3, "#e7e2d2");
      for (let i = -2; i <= 1; i++) {
        ctx.save(); ctx.translate(i * 11 + 5, 0); ctx.rotate(-.5);
        roundRect(-4, -10, 8, 20, 1, "#ef7836");
        ctx.restore();
      }
    }
    ctx.restore();
  }

  function drawTrafficCar(vehicle) {
    const angle = vehicle.horizontal
      ? vehicle.dir * Math.PI / 2
      : vehicle.dir > 0 ? Math.PI : 0;
    ctx.save();
    ctx.translate(vehicle.x, vehicle.y);
    ctx.rotate(angle);
    roundRect(-17, -31, 34, 62, 7, "#17243066");
    roundRect(-17, -25, 6, 15, 2, "#1c2630");
    roundRect(11, -25, 6, 15, 2, "#1c2630");
    roundRect(-17, 13, 6, 15, 2, "#1c2630");
    roundRect(11, 13, 6, 15, 2, "#1c2630");
    roundRect(-14, -31, 28, 61, 7, vehicle.color);
    roundRect(-11, -20, 22, 17, 3, "#579bba");
    roundRect(-11, 17, 22, 9, 3, "#355d76");
    roundRect(-11, -33, 8, 3, 1, "#fff1bc");
    roundRect(3, -33, 8, 3, 1, "#fff1bc");
    ctx.restore();
  }

  function isOnRoad(x, y) {
    const distanceX = Math.abs(x - Math.round(x / ROAD_SPACING) * ROAD_SPACING);
    const distanceY = Math.abs(y - Math.round(y / ROAD_SPACING) * ROAD_SPACING);
    return distanceX < ROAD_WIDTH / 2 || distanceY < ROAD_WIDTH / 2;
  }

  function update(dt) {
    if (game.mode !== "playing") return;
    game.invincible = Math.max(0, game.invincible - dt);
    // Power timers advance only during gameplay; they pause in menus and while paused.
    powerTick(dt);
    if (levelFlashTimer > 0) {
      levelFlashTimer = Math.max(0, levelFlashTimer - dt);
      if (levelFlashTimer === 0) refs.levelFlash.classList.add("hidden");
    }
    updateTraffic(dt);

    const onRoad = isOnRoad(car.x, car.y);
    const baseMaxSpeed = onRoad ? 145 + game.upgrade * 14 : 60 + game.upgrade * 4;
    const maxSpeed = baseMaxSpeed * (game.powerActive === "turbo" ? 1.75 : 1);
    const wanted = input.brake ? 28 : maxSpeed;
    const acceleration = input.brake ? 360 : game.powerActive === "turbo" ? 290 : 150;
    car.speed += clamp(wanted - car.speed, -acceleration * dt, acceleration * dt);
    const turn = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    car.angle += turn * (input.brake ? 3.8 : 2.35) * dt;

    const oldX = car.x, oldY = car.y;
    car.x += Math.sin(car.angle) * car.speed * dt;
    car.y -= Math.cos(car.angle) * car.speed * dt;
    const collision = getCollision();
    if (collision) {
      // Solid collision: taxis cannot drive through buildings or objects.
      car.x = oldX;
      car.y = oldY;
      car.speed = Math.min(0, car.speed * -.2);
      crash(collision);
      if (game.mode === "gameover") return;
    }

    if (dist(car, game.goal) < (game.powerActive === "magnet" ? 128 : 43)) {
      if (game.phase === "pickup") pickUp();
      else completed();
    }
    if (game.phase === "delivery" && game.powerActive !== "freeze") {
      game.time -= dt;
      if (game.time <= 0) failed();
    }
    if (toastTime > 0) {
      toastTime -= dt;
      if (toastTime <= 0) refs.toast.textContent = "";
    }
    hudClock += dt;
    if (hudClock >= .10) {
      updateHud();
      hudClock = 0;
    }
  }

  function drawWorld(t) {
    const ox = w / 2 - car.x;
    const oy = h * .55 - car.y;
    const left = car.x - w / 2 - ROAD_SPACING * 1.3;
    const right = car.x + w / 2 + ROAD_SPACING * 1.3;
    const top = car.y - h * .55 - ROAD_SPACING * 1.3;
    const bottom = car.y + h * .45 + ROAD_SPACING * 1.3;
    const ix0 = Math.floor(left / ROAD_SPACING), ix1 = Math.ceil(right / ROAD_SPACING);
    const iy0 = Math.floor(top / ROAD_SPACING), iy1 = Math.ceil(bottom / ROAD_SPACING);
    const regions = ["#74aa59", "#81b49a", "#a2bf7d", "#8dabbb", "#bea96e"];
    ctx.fillStyle = regions[(game.level - 1) % regions.length];
    ctx.fillRect(0, 0, w, h);
    ctx.save();
    ctx.translate(ox, oy);

    // Stable procedural blocks: geometry follows camera without needing map downloads.
    for (let ix = ix0; ix < ix1; ix++) {
      for (let iy = iy0; iy < iy1; iy++) {
        const px = ix * ROAD_SPACING + ROAD_WIDTH / 2 + 5;
        const py = iy * ROAD_SPACING + ROAD_WIDTH / 2 + 5;
        const bw = ROAD_SPACING - ROAD_WIDTH - 10;
        const seed = random01(ix, iy);
        roundRect(px, py, bw, bw, 12, seed > .65 ? "#80b967" : "#8fc078");
        roundRect(px + 8, py + 8, bw - 16, bw - 16, 9, "#6fa759");
        const bx = px + 7, by = py + 7;
        const bW = bw - 14, bH = bw - 14;
        const building = seed > .50 ? "#f5d3a0" : seed > .22 ? "#c9d5d3" : "#edb6ab";
        roundRect(bx + 4, by + 7, bW, bH, 5, "#356441a8");
        roundRect(bx, by, bW, bH, 5, building);
        roundRect(bx + 10, by + 10, bW - 20, bH - 20, 3, seed > .5 ? "#cf956f" : "#9fb3ac");
        // Air conditioner/window and a small tree in every block.
        roundRect(bx + bW / 2 - 12, by + bH / 2 - 10, 24, 20, 4, "#7e9ca9");
        ctx.fillStyle = "#3d915c";
        ctx.beginPath();
        ctx.arc(px + bw - 14, py + bw - 16, 11, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Roads: a seamless crossroads grid.
    ctx.fillStyle = "#404a53";
    for (let ix = ix0; ix <= ix1; ix++) {
      const x = ix * ROAD_SPACING;
      ctx.fillRect(x - ROAD_WIDTH / 2, top, ROAD_WIDTH, bottom - top);
    }
    for (let iy = iy0; iy <= iy1; iy++) {
      const y = iy * ROAD_SPACING;
      ctx.fillRect(left, y - ROAD_WIDTH / 2, right - left, ROAD_WIDTH);
    }
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#636b73";
    for (let ix = ix0; ix <= ix1; ix++) {
      const x = ix * ROAD_SPACING;
      ctx.beginPath(); ctx.moveTo(x - ROAD_WIDTH / 2 + 3, top); ctx.lineTo(x - ROAD_WIDTH / 2 + 3, bottom);
      ctx.moveTo(x + ROAD_WIDTH / 2 - 3, top); ctx.lineTo(x + ROAD_WIDTH / 2 - 3, bottom); ctx.stroke();
    }
    for (let iy = iy0; iy <= iy1; iy++) {
      const y = iy * ROAD_SPACING;
      ctx.beginPath(); ctx.moveTo(left, y - ROAD_WIDTH / 2 + 3); ctx.lineTo(right, y - ROAD_WIDTH / 2 + 3);
      ctx.moveTo(left, y + ROAD_WIDTH / 2 - 3); ctx.lineTo(right, y + ROAD_WIDTH / 2 - 3); ctx.stroke();
    }
    ctx.fillStyle = "#e9d58d";
    for (let ix = ix0; ix <= ix1; ix++) {
      const x = ix * ROAD_SPACING;
      for (let iy = iy0; iy <= iy1; iy++) {
        for (let m = 45; m < ROAD_SPACING - 25; m += 39)
          ctx.fillRect(x - 1.5, iy * ROAD_SPACING + m, 3, 17);
      }
    }
    for (let iy = iy0; iy <= iy1; iy++) {
      const y = iy * ROAD_SPACING;
      for (let ix = ix0; ix <= ix1; ix++) {
        for (let m = 45; m < ROAD_SPACING - 25; m += 39)
          ctx.fillRect(ix * ROAD_SPACING + m, y - 1.5, 17, 3);
      }
    }

    // Street obstacles and moving vehicles sit on top of the road surface.
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iy = iy0; iy <= iy1; iy++) {
        const obstacle = obstacleAt(ix, iy);
        if (obstacle) drawObstacle(obstacle);
      }
    }
    for (const vehicle of traffic) {
      if (vehicle.x > left - 60 && vehicle.x < right + 60 &&
          vehicle.y > top - 60 && vehicle.y < bottom + 60) drawTrafficCar(vehicle);
    }
    drawMarker(t);
    ctx.restore();
    if (game.powerActive) drawPowerAura(t);
    if (game.invincible <= 0 || Math.sin(t * 19) > -.15)
      drawTaxi(w / 2, h * .55, car.angle, game.phase === "delivery");
    drawVignette();
    if (game.mode === "playing" && game.invincible > 0) {
      ctx.fillStyle = "rgba(255,40,50," + (0.04 + 0.10 * Math.max(0, Math.sin(t * 14))) + ")";
      ctx.fillRect(0, 0, w, h);
    }
  }

  function drawMarker(t) {
    const x = game.goal.x, y = game.goal.y;
    const pulse = 1 + Math.sin(t * 4.6) * .08;
    const pickup = game.phase === "pickup";
    const highlight = pickup ? "#ffd14a" : "#52ffb2";
    ctx.save();
    ctx.translate(x, y);
    ctx.strokeStyle = highlight;
    ctx.lineWidth = 5;
    ctx.globalAlpha = .45;
    ctx.beginPath(); ctx.arc(0, 0, 43 * pulse, 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = pickup ? "#fff4c8" : "#9dfcd6";
    ctx.beginPath(); ctx.arc(0, 0, 28, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = pickup ? "#c58c08" : "#0a8a5e";
    ctx.stroke();
    if (pickup) {
      ctx.fillStyle = "#ffca2a";
      ctx.beginPath(); ctx.arc(0, 1, 21, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#e65b4d";
      for (let i = -1; i <= 1; i++) {
        ctx.beginPath(); ctx.arc(i * 7, -20, 6, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = "#19212c";
      ctx.beginPath(); ctx.arc(-8, -3, 3, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(8, -3, 3, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#ff8530";
      ctx.beginPath(); ctx.moveTo(-7, 5); ctx.lineTo(7, 5); ctx.lineTo(0, 13); ctx.closePath(); ctx.fill();
    } else {
      ctx.strokeStyle = "#137e52";
      ctx.lineWidth = 6;
      ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(-13, 1); ctx.lineTo(-3, 11); ctx.lineTo(16, -12); ctx.stroke();
    }
    ctx.restore();
  }

  function drawTaxi(x, y, angle, passenger) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.fillStyle = "#12253055";
    roundRect(-21, -30, 45, 71, 9, "#12253055");
    roundRect(-23, -21, 7, 18, 2, "#20262b");
    roundRect(16, -21, 7, 18, 2, "#20262b");
    roundRect(-23, 16, 7, 17, 2, "#20262b");
    roundRect(16, 16, 7, 17, 2, "#20262b");
    roundRect(-18, -34, 36, 70, 9, "#ffcb38");
    roundRect(-13, -23, 26, 18, 3, "#4f9eb4");
    roundRect(-13, 17, 26, 12, 3, "#2a5d79");
    roundRect(-10, -1, 20, 12, 4, passenger ? "#fff3b9" : "#fff9e8");
    ctx.fillStyle = passenger ? "#e0a113" : "#5c5344";
    ctx.font = "bold 9px system-ui";
    ctx.textAlign = "center";
    ctx.fillText(passenger ? "🐔" : "TAXI", 0, 8);
    roundRect(-13, -36, 10, 5, 2, "#fff6c8");
    roundRect(3, -36, 10, 5, 2, "#fff6c8");
    roundRect(-12, 33, 8, 3, 1, "#e66342");
    roundRect(4, 33, 8, 3, 1, "#e66342");
    ctx.restore();
  }

  function drawPowerAura(t) {
    const colors = {shield:"#54caff", turbo:"#ffb54a", freeze:"#a8f3ff",
      magnet:"#66efb3", double:"#ffe078"};
    ctx.save();
    ctx.translate(w / 2, h * .55);
    const pulse = Math.sin(t * 9) * 3;
    ctx.strokeStyle = colors[game.powerActive] || "#ffffff";
    ctx.globalAlpha = .7;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(0, 0, 49 + pulse, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = .25;
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.arc(0, 0, 57 + pulse, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  function drawVignette() {
    const grd = ctx.createRadialGradient(w * .5, h * .54, h * .12, w * .5, h * .54, h * .88);
    grd.addColorStop(0, "#071b2700");
    grd.addColorStop(1, "#071b2760");
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, w, h);
  }

  function frame(timestamp) {
    if (!lastFrame) lastFrame = timestamp;
    const delta = clamp((timestamp - lastFrame) / 1000, 0, .05);
    lastFrame = timestamp;
    update(delta);
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    drawWorld(timestamp / 1000);
    requestAnimationFrame(frame);
  }

  updateHud();
  setMode("menu");
  requestAnimationFrame(frame);
})();
