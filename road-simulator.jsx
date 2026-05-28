import { useState, useEffect, useRef } from "react";

// ─── CONSTANTS ────────────────────────────────────────────────────────────────
const SVG_W = 900, SVG_H = 560;
const CENTER_Y = SVG_H / 2;
const CITY_W = 82;
const ROAD_X1 = CITY_W, ROAD_X2 = SVG_W - CITY_W;
const ROAD_PX = ROAD_X2 - ROAD_X1;
const SHOULDER_H = { none: 0, narrow: 10, wide: 22 };
const MEDIAN_H = 26, MIN_ROADSIDE = 44;
const LANE_H = { narrow: 24, standard: 32, wide: 42 };
const SHOP_H_FIXED = 56;   // shop building height — never changes
const PARK_H_FIXED = 38;   // parking lot depth — never changes
const CAR_COLORS = ["#ef4444","#3b82f6","#f59e0b","#8b5cf6","#10b981","#f97316","#06b6d4","#ec4899"];
const N_SHOPS = 6;
const SHOP_W = 104;
const SHOP_STEP = Math.floor(ROAD_PX / N_SHOPS);
const SHOP_LEFT = Array.from({ length: N_SHOPS }, (_, i) => ROAD_X1 + 8 + i * SHOP_STEP);
const DRIVE_X = SHOP_LEFT.map(x => Math.round(x + SHOP_W / 2));
const SHOP_COLORS_T = ["#dc2626","#2563eb","#16a34a","#d97706","#7c3aed","#0891b2"];
const SHOP_COLORS_B = ["#b91c1c","#1d4ed8","#15803d","#b45309","#6d28d9","#0e7490"];

// ─── GEOMETRY (dynamic: road zone expands/contracts with lanes + lane width) ──
function getGeom(cfg) {
  const lh = LANE_H[cfg.laneWidth];
  const N = cfg.lanes;
  const shH = SHOULDER_H[cfg.shoulder];
  const roadH = N * 2 * lh + MEDIAN_H + shH * 2;
  const zTop = Math.max(MIN_ROADSIDE, CENTER_Y - roadH / 2);
  const shTopY = zTop;
  const rtY = shTopY + shH;
  const medY = rtY + N * lh;
  const ltY = medY + MEDIAN_H;
  const shBotY = ltY + N * lh;
  const zBot = shBotY + shH;
  const botH = SVG_H - zBot;
  // Parking lots are fixed height — green space grows behind them as lanes decrease
  const pkTopH = PARK_H_FIXED;
  const pkBotH = PARK_H_FIXED;
  const pkTopY = zTop - pkTopH;   // top of top parking lot (always flush with road edge)
  const pkBotY = zBot;            // top of bottom parking lot
  return { lh, N, zTop, zBot, shTopY, rtY, medY, ltY, shBotY, pkTopH, pkBotH, pkTopY, pkBotY };
}

// ─── STATS ────────────────────────────────────────────────────────────────────
function computeStats(cfg) {
  const N = cfg.lanes;
  const hasShopsTop = cfg.roadsideTop === "shops";
  const hasShopsBot = cfg.roadsideBottom === "shops";
  const hasShops = hasShopsTop || hasShopsBot;
  const hasTrees = cfg.roadsideTop === "trees" || cfg.roadsideBottom === "trees";

  // Speed: only minor adjustments from posted limit
  const lwAdj = { narrow: -3, standard: 0, wide: 3 }[cfg.laneWidth];
  const effSpeed = Math.max(10, cfg.speed + lwAdj - (hasShops ? 4 : 0) - (hasTrees ? 1 : 0));

  // Travel time via real physics: 4 miles at effSpeed
  const travelSec = Math.round((4 / effSpeed) * 3600);
  const tMins = Math.floor(travelSec / 60);
  const tSecs = travelSec % 60;
  const travelDisplay = `${tMins}:${String(tSecs).padStart(2, "0")}`;

  // Throughput (induced demand)
  const induced = [0, 1, 1.72, 2.18, 2.5][N];
  const throughput = Math.round(420 * induced * (hasShops ? 0.82 : 1));

  // Crashes: shops add independently — their crash effect is NOT cancelled by lower speed
  const spdF    = Math.pow(effSpeed / 45, 1.5);
  const medF    = { none:1, painted:0.88, barrier:0.62, planted:0.70, turn_lane:1.0 }[cfg.median];
  // Turn lane increases crash risk — more dramatically at higher speeds and with more lanes
  const tlMult  = cfg.median === "turn_lane"
    ? 1.12 + Math.max(0, (effSpeed - 35) / 10) * 0.05 + (N - 1) * 0.08
    : 1;
  const shldF   = { none:1, narrow:0.90, wide:0.78 }[cfg.shoulder];
  const lwF     = { narrow:0.88, standard:1, wide:1.12 }[cfg.laneWidth];
  const baseCrash = 22 + N * 9;
  const speedCrashes = Math.round(baseCrash * spdF * medF * shldF * lwF);
  // Shop crashes are added on top — lower speed does NOT offset driveway complexity
  const shopBonus = hasShops ? Math.round(baseCrash * 0.52 + 13) : 0;
  const total = Math.round((speedCrashes + shopBonus) * tlMult);

  // Deadly: exponential speed relationship (kinetic energy ∝ v²)
  const dSpdF = Math.pow(effSpeed / 45, 2.8);
  const deadly = Math.max(0, Math.round(((3 + N * 0.4) * dSpdF * medF * shldF + (hasShops ? 2.5 : 0)) * tlMult));
  const serious = Math.round(Math.max(deadly + 3, total * 0.22));

  // Build cost (realistic for 4-mile road)
  let cost = 5_000_000;
  cost += (N - 1) * 3_500_000;
  cost += { narrow: -400_000, standard: 0, wide: 800_000 }[cfg.laneWidth];
  cost += { none: 0, painted: 50_000, barrier: 2_000_000, planted: 1_500_000, turn_lane: 1_200_000 }[cfg.median];
  cost += (cfg.roadsideTop === "trees" ? 400_000 : 0) + (cfg.roadsideBottom === "trees" ? 400_000 : 0);
  cost += (cfg.roadsideTop === "shops" ? 650_000 : 0) + (cfg.roadsideBottom === "shops" ? 650_000 : 0);
  cost += { none: 0, narrow: 600_000, wide: 1_400_000 }[cfg.shoulder];

  return { effSpeed, travelDisplay, travelSec, throughput, total, deadly, serious, cost };
}

// ─── DEFAULTS & PRESETS ───────────────────────────────────────────────────────
const DEFAULT_CFG = { lanes:1, laneWidth:"standard", speed:45, median:"none", roadsideTop:"empty", roadsideBottom:"empty", shoulder:"none" };
const PRESETS = {
  "Default":     { ...DEFAULT_CFG },
  "Highway":     { lanes:3, laneWidth:"wide",     speed:65, median:"barrier",   roadsideTop:"empty", roadsideBottom:"empty", shoulder:"wide" },
  "Rural Road":  { lanes:1, laneWidth:"standard", speed:55, median:"none",      roadsideTop:"trees", roadsideBottom:"trees", shoulder:"narrow" },
  "Strip Mall":  { lanes:2, laneWidth:"wide",     speed:40, median:"turn_lane", roadsideTop:"shops", roadsideBottom:"shops", shoulder:"none" },
  "Safe Design": { lanes:1, laneWidth:"narrow",   speed:25, median:"planted",   roadsideTop:"trees", roadsideBottom:"trees", shoulder:"wide" },
};

// ─── COMPONENT ────────────────────────────────────────────────────────────────
export default function RoadSim() {
  const [cfg, setCfg] = useState(DEFAULT_CFG);
  const [popup, setPopup] = useState(null);
  const [prevStats, setPrevStats] = useState(null);
  const containerRef = useRef(null);
  const canvasRef = useRef(null);
  const sim = useRef({
    cfg: DEFAULT_CFG,
    geom: getGeom(DEFAULT_CFG),
    stats: computeStats(DEFAULT_CFG),
    cars: [],
    tlCars: [],
    raf: null,
  });

  const stats = computeStats(cfg);
  const geom = getGeom(cfg);

  // Sync sim state on config change
  useEffect(() => {
    setPrevStats(computeStats(sim.current.cfg));
    sim.current.cfg = cfg;
    sim.current.geom = getGeom(cfg);
    sim.current.stats = computeStats(cfg);
    sim.current.cars = [];
    sim.current.tlCars = [];
  }, [cfg]);

  // ── Animation loop ──────────────────────────────────────────────────────────
  useEffect(() => {
    function tick() {
      const canvas = canvasRef.current;
      if (!canvas) { sim.current.raf = requestAnimationFrame(tick); return; }
      const ctx = canvas.getContext("2d");
      const { cfg: c, geom: g, stats: s } = sim.current;
      const cars = sim.current.cars;
      const N = c.lanes;
      const lh = g.lh;
      const hasShopsTop = c.roadsideTop === "shops";
      const hasShopsBot = c.roadsideBottom === "shops";
      const hasShops = hasShopsTop || hasShopsBot;
      const baseSpd = s.effSpeed * 0.105;
      const targetN = Math.min(28, Math.max(3, N * 4 + Math.round(s.effSpeed * 0.09)));

      // Spawn cars
      while (cars.length < targetN) {
        const dir = Math.random() < 0.5 ? "right" : "left";
        const lane = Math.floor(Math.random() * N);
        const baseY = dir === "right"
          ? g.rtY + lane * lh + lh / 2
          : g.ltY + lane * lh + lh / 2;
        cars.push({
          x: dir === "right" ? ROAD_X1 - 30 : ROAD_X2 + 30,
          y: baseY, baseY, dir,
          speed: baseSpd * (0.78 + Math.random() * 0.44),
          color: CAR_COLORS[Math.floor(Math.random() * CAR_COLORS.length)],
          cw: 15 + Math.random() * 8,
          ch: Math.min(lh * 0.66, 24),
          turning: false, turnX: 0, turnPhase: "none",
          turnTimer: 0, turnTargetY: 0, isBraking: false,
        });
      }

      ctx.clearRect(0, 0, canvas.width, canvas.height);

      // ── Car-following: prevent cars driving through each other ───────────────
      // Pre-pass: compute a follow-factor (0=stopped, 1=full speed) for every car
      const SAFE_GAP = 46; // bumper-to-bumper gap at which full speed is allowed
      const STOP_GAP = 3;  // gap at which the car stops
      cars.forEach(car => {
        if (car.turning) { car.ff = 1; return; }
        let minGap = Infinity;
        cars.forEach(other => {
          if (other === car || other.dir !== car.dir) return;
          if (other.turnPhase === "parked") return;
          if (Math.abs(other.y - car.y) > lh * 0.55) return; // different lane
          const dist = car.dir === "right" ? other.x - car.x : car.x - other.x;
          if (dist > 0) {
            const gap = dist - (car.cw + other.cw) / 2; // bumper-to-bumper
            if (gap < minGap) minGap = gap;
          }
        });
        car.ff = minGap === Infinity
          ? 1
          : Math.max(0, Math.min(1, (minGap - STOP_GAP) / (SAFE_GAP - STOP_GAP)));
      });

      sim.current.cars = cars.filter(car => {
        // Possibly initiate a shop turn
        if (hasShops && !car.turning) {
          const canTurnTop = hasShopsTop && car.dir === "right";
          const canTurnBot = hasShopsBot && car.dir === "left";
          if ((canTurnTop || canTurnBot) && Math.random() < 0.0022) {
            const upcoming = DRIVE_X.filter(dx =>
              car.dir === "right" ? dx > car.x + 40 : dx < car.x - 40
            );
            if (upcoming.length > 0) {
              car.turning = true;
              car.turnX = car.dir === "right" ? Math.min(...upcoming) : Math.max(...upcoming);
              car.turnTargetY = canTurnTop
                ? g.pkTopY + g.pkTopH / 2
                : g.pkBotY + g.pkBotH / 2;
              car.turnPhase = "approaching";
              car.turnTimer = 0;
            }
          }
        }

        // State machine for turning
        if (car.turning) {
          const dist = car.dir === "right" ? car.turnX - car.x : car.x - car.turnX;
          if (car.turnPhase === "approaching") {
            car.isBraking = dist < 90 && dist > 0;
            const sf = dist < 90 ? Math.max(0.05, dist / 90) : 1;
            car.dir === "right" ? (car.x += car.speed * sf) : (car.x -= car.speed * sf);
            if (dist <= 5) { car.x = car.turnX; car.turnPhase = "turning"; car.turnTimer = 0; }
          } else if (car.turnPhase === "turning") {
            car.turnTimer++;
            car.y = car.baseY + (car.turnTargetY - car.baseY) * Math.min(1, car.turnTimer / 20);
            if (car.turnTimer >= 20) { car.y = car.turnTargetY; car.turnPhase = "parked"; car.turnTimer = 0; }
          } else if (car.turnPhase === "parked") {
            car.x = car.turnX; car.y = car.turnTargetY; car.turnTimer++;
            if (car.turnTimer > 100 + Math.floor(Math.random() * 80)) {
              car.turnPhase = "merging"; car.turnTimer = 0;
            }
            return true; // alive but not drawn (static parked cars drawn separately)
          } else if (car.turnPhase === "merging") {
            car.x = car.turnX; car.isBraking = true; car.turnTimer++;
            car.y = car.turnTargetY + (car.baseY - car.turnTargetY) * Math.min(1, car.turnTimer / 20);
            if (car.turnTimer >= 20) {
              car.y = car.baseY; car.turning = false; car.isBraking = false; car.turnPhase = "none";
            }
          }
        } else {
          car.isBraking = (car.ff ?? 1) < 0.7;
          const move = car.speed * (car.ff ?? 1);
          car.dir === "right" ? (car.x += move) : (car.x -= move);
        }

        if (car.dir === "right" && car.x > ROAD_X2 + 35) return false;
        if (car.dir === "left" && car.x < ROAD_X1 - 35) return false;

        // Draw car
        const sx = car.x - car.cw / 2, sy = car.y - car.ch / 2;
        ctx.fillStyle = car.color;
        ctx.beginPath(); ctx.roundRect(sx, sy, car.cw, car.ch, 3); ctx.fill();
        // Windshield
        ctx.fillStyle = "rgba(255,255,255,0.32)";
        ctx.fillRect(
          car.dir === "right" ? sx + car.cw * 0.6 : sx + car.cw * 0.18,
          sy + car.ch * 0.2, car.cw * 0.22, car.ch * 0.55
        );
        // Lights
        if (car.isBraking) {
          ctx.fillStyle = "#fca5a5";
          const bx = car.dir === "right" ? sx : sx + car.cw - 3;
          ctx.fillRect(bx, sy + car.ch * 0.15, 3, car.ch * 0.28);
          ctx.fillRect(bx, sy + car.ch * 0.57, 3, car.ch * 0.28);
        } else {
          ctx.fillStyle = car.dir === "right" ? "#fef08a" : "#ef4444";
          const fx = car.dir === "right" ? sx + car.cw - 3 : sx;
          ctx.fillRect(fx, sy + car.ch * 0.18, 3, car.ch * 0.26);
          ctx.fillRect(fx, sy + car.ch * 0.56, 3, car.ch * 0.26);
        }
        return true;
      });

      // Static parked cars in shop lots
      if (hasShopsTop) {
        DRIVE_X.forEach((dx, i) => {
          ctx.fillStyle = CAR_COLORS[(i * 3 + 2) % CAR_COLORS.length];
          ctx.beginPath(); ctx.roundRect(dx - 11, g.pkTopY + g.pkTopH / 2 - 6, 22, 13, 2); ctx.fill();
        });
      }
      if (hasShopsBot) {
        DRIVE_X.forEach((dx, i) => {
          ctx.fillStyle = CAR_COLORS[(i * 2 + 1) % CAR_COLORS.length];
          ctx.beginPath(); ctx.roundRect(dx - 11, g.pkBotY + g.pkBotH / 2 - 6, 22, 13, 2); ctx.fill();
        });
      }

      while (sim.current.cars.length > targetN + 10) sim.current.cars.shift();

      // ── Turn lane cars ───────────────────────────────────────────────────────
      const hasTurnLane = c.median === "turn_lane";
      const medCY = g.medY + MEDIAN_H / 2;

      // Spawn new turn lane car
      if (hasTurnLane && sim.current.tlCars.length < 3 && Math.random() < 0.004) {
        const dir = Math.random() < 0.5 ? "right" : "left";
        const laneIdx = N - 1;
        const laneY = dir === "right"
          ? g.rtY + laneIdx * lh + lh / 2
          : g.ltY + laneIdx * lh + lh / 2;
        // Trigger X: where car will merge into turn lane
        const trigX = ROAD_X1 + 100 + Math.random() * (ROAD_PX - 200);
        // Find first shop driveway AHEAD of trigX in travel direction
        const aheadDrives = dir === "right"
          ? DRIVE_X.filter(dx => dx > trigX + 30).sort((a, b) => a - b)
          : DRIVE_X.filter(dx => dx < trigX - 30).sort((a, b) => b - a);
        const canShop = aheadDrives.length > 0 &&
          ((dir === "right" && c.roadsideTop === "shops") ||
           (dir === "left"  && c.roadsideBottom === "shops"));
        const type = (canShop && Math.random() < 0.65) ? "shop" : "uturn";
        const parkY = dir === "right" ? g.pkTopY + g.pkTopH / 2 : g.pkBotY + g.pkBotH / 2;
        const destX = type === "shop"
          ? aheadDrives[0]
          : Math.max(ROAD_X1 + 50, Math.min(ROAD_X2 - 50,
              dir === "right" ? trigX + 70 + Math.random() * 100 : trigX - 70 - Math.random() * 100));
        sim.current.tlCars.push({
          x: dir === "right" ? ROAD_X1 - 28 : ROAD_X2 + 28,
          y: laneY, laneY, medCY, lh, trigX, destX, parkY,
          dir, type,
          speed: baseSpd * (0.85 + Math.random() * 0.25),
          color: CAR_COLORS[Math.floor(Math.random() * CAR_COLORS.length)],
          cw: 15 + Math.random() * 7, ch: Math.min(lh * 0.66, 24),
          phase: "approaching", timer: 0, isBraking: false,
          visitedDrives: type === "shop" ? [destX] : [],
          uturnY: null, ff: 1,
        });
      }

      // Collision pre-pass for cars driving along the turn lane
      const tlDriving = sim.current.tlCars.filter(tc => tc.phase === "in_lane");
      sim.current.tlCars.forEach(car => {
        if (car.phase !== "in_lane") { car.ff = 1; return; }
        let minGap = Infinity;
        tlDriving.forEach(other => {
          if (other === car || other.dir !== car.dir) return;
          const dist = car.dir === "right" ? other.x - car.x : car.x - other.x;
          if (dist > 0) {
            const gap = dist - (car.cw + other.cw) / 2;
            if (gap < minGap) minGap = gap;
          }
        });
        car.ff = minGap === Infinity ? 1 : Math.max(0, Math.min(1, (minGap - 3) / 44));
      });

      sim.current.tlCars = sim.current.tlCars.filter(car => {
        if (car.phase === "approaching") {
          const dist = car.dir === "right" ? car.trigX - car.x : car.x - car.trigX;
          car.isBraking = dist < 90;
          const sf = dist < 90 ? Math.max(0.08, dist / 90) : 1;
          car.dir === "right" ? (car.x += car.speed * sf) : (car.x -= car.speed * sf);
          if (dist <= 4) { car.x = car.trigX; car.phase = "merging_in"; car.timer = 0; }

        } else if (car.phase === "merging_in") {
          car.timer++;
          car.y = car.laneY + (medCY - car.laneY) * Math.min(1, car.timer / 16);
          car.isBraking = true;
          if (car.timer >= 16) { car.y = medCY; car.phase = "in_lane"; car.timer = 0; car.isBraking = false; }

        } else if (car.phase === "in_lane") {
          // Drive along turn lane to destX, respecting cars ahead
          const dist = car.dir === "right" ? car.destX - car.x : car.x - car.destX;
          const distSf = dist < 55 ? Math.max(0.06, dist / 55) : 1;
          const sf = Math.min(distSf, car.ff);
          car.isBraking = sf < 0.75;
          car.dir === "right" ? (car.x += car.speed * sf) : (car.x -= car.speed * sf);
          if (dist <= 5) {
            car.x = car.destX;
            car.phase = car.type === "shop" ? "exiting_shop" : "uturn_drift";
            car.timer = 0;
          }

        } else if (car.phase === "exiting_shop") {
          car.timer++;
          car.y = medCY + (car.parkY - medCY) * Math.min(1, car.timer / 20);
          car.isBraking = true;
          if (car.timer >= 20) { car.y = car.parkY; car.phase = "parked_shop"; car.timer = 0; }

        } else if (car.phase === "parked_shop") {
          // Wait in parking lot, then decide what to do next
          car.timer++;
          if (car.timer > 90 + Math.floor(Math.random() * 70)) {
            const visited = car.visitedDrives;
            const nextDrives = car.dir === "right"
              ? DRIVE_X.filter(dx => dx > car.x + 30 && !visited.includes(dx)).sort((a, b) => a - b)
              : DRIVE_X.filter(dx => dx < car.x - 30 && !visited.includes(dx)).sort((a, b) => b - a);
            const canNext = nextDrives.length > 0 &&
              ((car.dir === "right" && c.roadsideTop === "shops") ||
               (car.dir === "left"  && c.roadsideBottom === "shops"));
            car.type = (canNext && Math.random() < 0.5) ? "shop" : "uturn";
            if (car.type === "shop") {
              car.destX = nextDrives[0];
              car.visitedDrives = [...visited, car.destX];
            } else {
              car.destX = Math.max(ROAD_X1 + 50, Math.min(ROAD_X2 - 50,
                car.dir === "right" ? car.x + 60 + Math.random() * 80 : car.x - 60 - Math.random() * 80));
            }
            car.phase = "leaving_parking"; car.timer = 0;
          }
          return true; // alive but not drawn while parked

        } else if (car.phase === "leaving_parking") {
          car.timer++;
          car.y = car.parkY + (medCY - car.parkY) * Math.min(1, car.timer / 16);
          car.isBraking = true;
          if (car.timer >= 16) { car.y = medCY; car.phase = "in_lane"; car.timer = 0; car.isBraking = false; }

        } else if (car.phase === "uturn_drift") {
          if (!car.uturnY) {
            const oppIdx = Math.floor(Math.random() * N);
            car.uturnY = car.dir === "right"
              ? g.ltY + oppIdx * lh + lh / 2
              : g.rtY + oppIdx * lh + lh / 2;
          }
          car.timer++;
          car.y = medCY + (car.uturnY - medCY) * Math.min(1, car.timer / 18);
          car.isBraking = true;
          if (car.timer >= 18) {
            car.y = car.uturnY;
            car.dir = car.dir === "right" ? "left" : "right";
            car.isBraking = false; car.phase = "merged";
          }

        } else if (car.phase === "merged") {
          car.dir === "right" ? (car.x += car.speed) : (car.x -= car.speed);
          if (car.x > ROAD_X2 + 35 || car.x < ROAD_X1 - 35) return false;
        }

        // Draw
        const sx = car.x - car.cw / 2, sy = car.y - car.ch / 2;
        ctx.fillStyle = car.color;
        ctx.beginPath(); ctx.roundRect(sx, sy, car.cw, car.ch, 3); ctx.fill();
        ctx.fillStyle = "rgba(255,255,255,0.32)";
        ctx.fillRect(car.dir === "right" ? sx+car.cw*0.6 : sx+car.cw*0.18, sy+car.ch*0.2, car.cw*0.22, car.ch*0.55);
        if (car.isBraking) {
          ctx.fillStyle = "#fca5a5";
          const bx = car.dir === "right" ? sx : sx + car.cw - 3;
          ctx.fillRect(bx, sy+car.ch*0.15, 3, car.ch*0.28);
          ctx.fillRect(bx, sy+car.ch*0.57, 3, car.ch*0.28);
        } else {
          ctx.fillStyle = car.dir === "right" ? "#fef08a" : "#ef4444";
          const fx = car.dir === "right" ? sx + car.cw - 3 : sx;
          ctx.fillRect(fx, sy+car.ch*0.18, 3, car.ch*0.26);
          ctx.fillRect(fx, sy+car.ch*0.56, 3, car.ch*0.26);
        }
        return true;
      });
      sim.current.raf = requestAnimationFrame(tick);
    }
    sim.current.raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(sim.current.raf);
  }, []);

  function apply(k, v) { setCfg(c => ({ ...c, [k]: v })); setPopup(null); }

  function handleClick(e) {
    if (popup) { setPopup(null); return; }
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const sx = (e.clientX - rect.left) / rect.width * SVG_W;
    const sy = (e.clientY - rect.top) / rect.height * SVG_H;
    if (sx < ROAD_X1 || sx > ROAD_X2) return;
    if (sy < geom.zTop) setPopup({ type: "roadsideTop", x: e.clientX, y: e.clientY });
    else if (sy > geom.zBot) setPopup({ type: "roadsideBottom", x: e.clientX, y: e.clientY });
    else if (sy >= geom.medY - 4 && sy <= geom.medY + MEDIAN_H + 4)
      setPopup({ type: "median", x: e.clientX, y: e.clientY });
  }

  // ── Derived render values ────────────────────────────────────────────────────
  const g = geom;
  const N = cfg.lanes;
  const lh = g.lh;
  const topH = g.zTop;
  const botH = SVG_H - g.zBot;
  const treeXs = Array.from({ length: 11 }, (_, i) => ROAD_X1 + 40 + i * Math.floor(ROAD_PX / 11));

  const laneDashes = [];
  for (let i = 1; i < N; i++) {
    laneDashes.push(
      <line key={`rd${i}`} x1={ROAD_X1} y1={g.rtY+i*lh} x2={ROAD_X2} y2={g.rtY+i*lh} stroke="white" strokeWidth="1.5" strokeDasharray="16,12" opacity="0.38"/>,
      <line key={`ld${i}`} x1={ROAD_X1} y1={g.ltY+i*lh} x2={ROAD_X2} y2={g.ltY+i*lh} stroke="white" strokeWidth="1.5" strokeDasharray="16,12" opacity="0.38"/>
    );
  }

  const roadsideColor = s => s === "trees" ? "#15803d" : "#4ade80";

  return (
    <div style={{ fontFamily:"'Courier New',monospace", background:"#0a0e1a", minHeight:"100vh", color:"white", padding:"12px 16px", userSelect:"none" }}>

      {/* Header */}
      <div style={{ textAlign:"center", marginBottom:10 }}>
        <div style={{ fontSize:10, letterSpacing:4, color:"#64748b" }}>URBAN PLANNING LAB</div>
        <div style={{ fontSize:21, fontWeight:800, letterSpacing:2, color:"#f8fafc" }}>🛣️ ROAD DESIGNER</div>
        <div style={{ fontSize:10, color:"#475569", marginTop:2 }}>4-mile road between City A and City B</div>
      </div>

      {/* Presets */}
      <div style={{ display:"flex", gap:5, marginBottom:10, flexWrap:"wrap", justifyContent:"center" }}>
        <span style={{ fontSize:9, color:"#475569", alignSelf:"center", marginRight:4, letterSpacing:1 }}>PRESETS:</span>
        {Object.keys(PRESETS).map(name => {
          const active = JSON.stringify(cfg) === JSON.stringify(PRESETS[name]);
          return (
            <button key={name} onClick={() => { setCfg(PRESETS[name]); setPopup(null); }} style={{
              padding:"4px 10px", border:`1px solid ${active?"#6366f1":"#334155"}`, borderRadius:20,
              cursor:"pointer", background:active?"#1e1b4b":"transparent",
              color:active?"#e0e7ff":"#64748b", fontSize:9, letterSpacing:1,
              fontFamily:"'Courier New',monospace",
            }}>{name.toUpperCase()}</button>
          );
        })}
      </div>

      {/* Stats bar */}
      <div style={{ display:"grid", gridTemplateColumns:"repeat(7,1fr)", gap:6, marginBottom:10 }}>
        {[
          { label:"BUILD COST",  icon:"💰", col:"#4ade80", val: stats.cost >= 1e6 ? `$${(stats.cost/1e6).toFixed(1)}M` : `$${(stats.cost/1e3).toFixed(0)}k`, raw:stats.cost,        prev:prevStats?.cost },
          { label:"CARS/DAY",   icon:"🚗", col:"#60a5fa", val: stats.throughput.toLocaleString(), raw:stats.throughput,  prev:prevStats?.throughput },
          { label:"CRASHES/YR", icon:"💥", col:"#fbbf24", val: stats.total,    raw:stats.total,         prev:prevStats?.total },
          { label:"DEADLY/YR",  icon:"☠️", col:"#ef4444", val: stats.deadly,   raw:stats.deadly,        prev:prevStats?.deadly },
          { label:"SERIOUS/YR", icon:"🚑", col:"#f97316", val: stats.serious,  raw:stats.serious,       prev:prevStats?.serious },
          { label:"AVG SPEED",  icon:"⚡", col:"#a78bfa", val: `${stats.effSpeed}mph`, raw:stats.effSpeed, prev:prevStats?.effSpeed },
          { label:"TRAVEL TIME",icon:"⏱️", col:"#34d399", val: stats.travelDisplay,  raw:stats.travelSec, prev:prevStats?.travelSec },
        ].map(({ label, icon, col, val, raw, prev }) => {
          const delta = prev != null ? raw - prev : 0;
          return (
            <div key={label} style={{ background:"#0f172a", borderRadius:8, padding:"8px 3px", textAlign:"center", border:`1px solid ${col}22`, position:"relative" }}>
              <div style={{ fontSize:14, marginBottom:1 }}>{icon}</div>
              <div style={{ fontSize:16, fontWeight:800, color:col }}>{val}</div>
              {Math.abs(delta) > 0.01 && (
                <div style={{ fontSize:9, color:delta>0?"#f87171":"#4ade80", position:"absolute", top:3, right:5 }}>{delta>0?"▲":"▼"}</div>
              )}
              <div style={{ fontSize:8, color:"#475569", marginTop:2, letterSpacing:0.8 }}>{label}</div>
            </div>
          );
        })}
      </div>

      {/* Road visualization */}
      <div ref={containerRef} style={{ position:"relative", cursor:"crosshair", borderRadius:10, overflow:"hidden", border:"1px solid #1e293b" }} onClick={handleClick}>
        <svg viewBox={`0 0 ${SVG_W} ${SVG_H}`} width="100%" style={{ display:"block" }}>

          {/* Ground */}
          <rect width={SVG_W} height={SVG_H} fill="#1a2e1a"/>

          {/* Roadsides */}
          <rect x={ROAD_X1} y={0}       width={ROAD_PX} height={g.zTop}        fill={roadsideColor(cfg.roadsideTop)}    opacity="0.88"/>
          <rect x={ROAD_X1} y={g.zBot}  width={ROAD_PX} height={SVG_H-g.zBot}  fill={roadsideColor(cfg.roadsideBottom)} opacity="0.88"/>

          {/* Trees — top */}
          {cfg.roadsideTop === "trees" && topH > 32 && treeXs.map((tx, i) => {
            const my = topH / 2; const tr = Math.min(20, topH/3.2); const th = Math.min(24, topH/2.5);
            return <g key={`tt${i}`} transform={`translate(${tx},${my})`}>
              <rect x={-3} y={tr-6} width={6} height={Math.min(20, topH/3)} fill="#78350f"/>
              <ellipse cx={0} cy={-tr+5} rx={tr} ry={th} fill="#166534"/>
              <ellipse cx={0} cy={-tr} rx={tr*0.68} ry={th*0.62} fill="#15803d"/>
            </g>;
          })}

          {/* Trees — bottom */}
          {cfg.roadsideBottom === "trees" && botH > 32 && treeXs.map((tx, i) => {
            const my = g.zBot + botH/2; const tr = Math.min(20, botH/3.2); const th = Math.min(24, botH/2.5);
            return <g key={`tb${i}`} transform={`translate(${tx},${my})`}>
              <rect x={-3} y={tr-6} width={6} height={Math.min(20, botH/3)} fill="#78350f"/>
              <ellipse cx={0} cy={-tr+5} rx={tr} ry={th} fill="#166534"/>
              <ellipse cx={0} cy={-tr} rx={tr*0.68} ry={th*0.62} fill="#15803d"/>
            </g>;
          })}

          {/* Shops — top: buildings set back, parking lot between shop and road */}
          {cfg.roadsideTop === "shops" && <>
            {/* Parking lot surface */}
            <rect x={ROAD_X1} y={g.pkTopY} width={ROAD_PX} height={g.pkTopH} fill="#374151"/>
            {/* Parking space lines */}
            {Array.from({ length: Math.floor(ROAD_PX / 20) }, (_, i) => (
              <line key={`plt${i}`} x1={ROAD_X1+i*20} y1={g.pkTopY+2} x2={ROAD_X1+i*20} y2={g.zTop-2} stroke="white" strokeWidth="0.6" opacity="0.25"/>
            ))}
            {/* Driveways: gaps connecting parking lot to road */}
            {DRIVE_X.map((dx, i) => (
              <rect key={`dt${i}`} x={dx-11} y={g.pkTopY} width={22} height={g.pkTopH} fill="#4b5563"/>
            ))}
            {/* Shop buildings — fixed size, set back behind parking lot */}
            {SHOP_LEFT.map((sx, i) => {
              const shopTop = g.pkTopY - 2 - SHOP_H_FIXED;
              return <g key={`st${i}`} transform={`translate(${sx},${Math.max(2, shopTop)})`}>
                <rect x={0} y={0} width={SHOP_W} height={SHOP_H_FIXED} fill={SHOP_COLORS_T[i]} rx={3}/>
                <rect x={0} y={0} width={SHOP_W} height={18} fill="rgba(0,0,0,0.28)" rx={3}/>
                <rect x={10} y={24} width={26} height={SHOP_H_FIXED-30} fill="#bae6fd" opacity="0.8"/>
                <rect x={54} y={28} width={22} height={SHOP_H_FIXED-34} fill="#bae6fd" opacity="0.8"/>
                <text x={52} y={13} textAnchor="middle" fill="white" fontSize={8} fontWeight="bold" fontFamily="monospace">SHOP {i+1}</text>
              </g>;
            })}
          </>}

          {/* Shops — bottom: buildings set back, parking lot between road and shop */}
          {cfg.roadsideBottom === "shops" && <>
            {/* Parking lot surface */}
            <rect x={ROAD_X1} y={g.pkBotY} width={ROAD_PX} height={g.pkBotH} fill="#374151"/>
            {/* Parking space lines */}
            {Array.from({ length: Math.floor(ROAD_PX / 20) }, (_, i) => (
              <line key={`plb${i}`} x1={ROAD_X1+i*20} y1={g.pkBotY+2} x2={ROAD_X1+i*20} y2={g.pkBotY+g.pkBotH-2} stroke="white" strokeWidth="0.6" opacity="0.25"/>
            ))}
            {/* Driveways */}
            {DRIVE_X.map((dx, i) => (
              <rect key={`db${i}`} x={dx-11} y={g.pkBotY} width={22} height={g.pkBotH} fill="#4b5563"/>
            ))}
            {/* Shop buildings — fixed size, set back behind parking lot */}
            {SHOP_LEFT.map((sx, i) => {
              const shopTop = g.pkBotY + g.pkBotH + 2;
              return <g key={`sb${i}`} transform={`translate(${sx},${shopTop})`}>
                <rect x={0} y={0} width={SHOP_W} height={SHOP_H_FIXED} fill={SHOP_COLORS_B[i]} rx={3}/>
                <rect x={0} y={0} width={SHOP_W} height={18} fill="rgba(0,0,0,0.28)" rx={3}/>
                <rect x={10} y={24} width={26} height={SHOP_H_FIXED-30} fill="#bae6fd" opacity="0.8"/>
                <rect x={54} y={28} width={22} height={SHOP_H_FIXED-34} fill="#bae6fd" opacity="0.8"/>
                <text x={52} y={13} textAnchor="middle" fill="white" fontSize={8} fontWeight="bold" fontFamily="monospace">SHOP {i+1}</text>
              </g>;
            })}
          </>}

          {/* Road surface */}
          <rect x={ROAD_X1} y={g.zTop} width={ROAD_PX} height={g.zBot-g.zTop} fill="#292524"/>

          {/* Shoulders */}
          {cfg.shoulder !== "none" && <>
            <rect x={ROAD_X1} y={g.shTopY} width={ROAD_PX} height={SHOULDER_H[cfg.shoulder]} fill="#a8a29e"/>
            <rect x={ROAD_X1} y={g.shBotY} width={ROAD_PX} height={SHOULDER_H[cfg.shoulder]} fill="#a8a29e"/>
            <line x1={ROAD_X1} y1={g.rtY} x2={ROAD_X2} y2={g.rtY} stroke="white" strokeWidth="2" opacity="0.9"/>
            <line x1={ROAD_X1} y1={g.shBotY} x2={ROAD_X2} y2={g.shBotY} stroke="white" strokeWidth="2" opacity="0.9"/>
          </>}
          {cfg.shoulder === "none" && <>
            <line x1={ROAD_X1} y1={g.rtY}      x2={ROAD_X2} y2={g.rtY}      stroke="white" strokeWidth="2" opacity="0.6"/>
            <line x1={ROAD_X1} y1={g.ltY+N*lh} x2={ROAD_X2} y2={g.ltY+N*lh} stroke="white" strokeWidth="2" opacity="0.6"/>
          </>}

          {/* Median */}
          {cfg.median === "none" && <>
            <line x1={ROAD_X1} y1={g.medY+4}          x2={ROAD_X2} y2={g.medY+4}          stroke="#fbbf24" strokeWidth="2.5"/>
            <line x1={ROAD_X1} y1={g.medY+MEDIAN_H-4} x2={ROAD_X2} y2={g.medY+MEDIAN_H-4} stroke="#fbbf24" strokeWidth="2.5"/>
          </>}
          {cfg.median === "painted" && <rect x={ROAD_X1} y={g.medY} width={ROAD_PX} height={MEDIAN_H} fill="#fbbf24" opacity="0.48"/>}
          {cfg.median === "barrier" && <>
            <rect x={ROAD_X1} y={g.medY} width={ROAD_PX} height={MEDIAN_H} fill="#78716c"/>
            {Array.from({length:37},(_,i) => <rect key={i} x={ROAD_X1+i*20} y={g.medY+2} width={14} height={MEDIAN_H-4} rx={2} fill="#a8a29e"/>)}
          </>}
          {cfg.median === "planted" && <>
            <rect x={ROAD_X1} y={g.medY} width={ROAD_PX} height={MEDIAN_H} fill="#15803d"/>
            {Array.from({length:17},(_,i) => <circle key={i} cx={ROAD_X1+22+i*42} cy={g.medY+MEDIAN_H/2} r={7} fill="#166534"/>)}
          </>}
          {cfg.median === "turn_lane" && <>
            <rect x={ROAD_X1} y={g.medY} width={ROAD_PX} height={MEDIAN_H} fill="#1f1d1b"/>
            <line x1={ROAD_X1} y1={g.medY+2}          x2={ROAD_X2} y2={g.medY+2}          stroke="#fbbf24" strokeWidth="2"/>
            <line x1={ROAD_X1} y1={g.medY+MEDIAN_H-2} x2={ROAD_X2} y2={g.medY+MEDIAN_H-2} stroke="#fbbf24" strokeWidth="2"/>
            {Array.from({length:9},(_,i) =>
              <text key={i} x={ROAD_X1+44+i*80} y={g.medY+MEDIAN_H/2+4} textAnchor="middle" fill="#fbbf24" fontSize={11} opacity={0.75} fontFamily="monospace">⇅</text>
            )}
          </>}

          {/* Lane markings */}
          {laneDashes}
          <line x1={ROAD_X1} y1={g.ltY+N*lh} x2={ROAD_X2} y2={g.ltY+N*lh} stroke="white" strokeWidth="2" opacity="0.6"/>

          {/* Direction labels */}
          <text x={ROAD_X1+16} y={g.rtY+N*lh/2+4} fill="rgba(255,255,255,0.15)" fontSize={12} fontFamily="monospace">→ CITY B</text>
          <text x={ROAD_X1+16} y={g.ltY+N*lh/2+4} fill="rgba(255,255,255,0.15)" fontSize={12} fontFamily="monospace">← CITY A</text>

          {/* Speed sign */}
          <g transform={`translate(${ROAD_X2-50},${g.rtY-2})`}>
            <rect x={0} y={-28} width={38} height={44} rx={4} fill="white" stroke="#dc2626" strokeWidth={3}/>
            <text x={19} y={-14} textAnchor="middle" fill="#1c1917" fontSize={7} fontWeight="bold" fontFamily="monospace">SPEED</text>
            <text x={19} y={-3}  textAnchor="middle" fill="#1c1917" fontSize={7} fontWeight="bold" fontFamily="monospace">LIMIT</text>
            <text x={19} y={13}  textAnchor="middle" fill="#1c1917" fontSize={15} fontWeight="800" fontFamily="monospace">{cfg.speed}</text>
          </g>

          {/* City A */}
          <rect x={0} y={0} width={CITY_W} height={SVG_H} fill="#1e3a5f"/>
          {[[6,165,26,175],[22,140,20,200],[44,155,24,182],[58,175,18,170]].map(([x,y,w,h],i) => (
            <g key={`ca${i}`}>
              <rect x={x} y={y} width={w} height={h} fill={`hsl(215,50%,${28+i*7}%)`} rx={2}/>
              {Array.from({length:4}).map((_,j) => <rect key={j} x={x+3+(j%2)*11} y={y+8+Math.floor(j/2)*22} width={7} height={11} fill="rgba(254,240,138,0.55)" rx={1}/>)}
            </g>
          ))}
          <rect x={0} y={SVG_H-22} width={CITY_W} height={22} fill="rgba(0,0,0,0.5)"/>
          <text x={CITY_W/2} y={SVG_H-8} textAnchor="middle" fill="white" fontSize={10} fontWeight="bold" fontFamily="monospace">CITY A</text>

          {/* City B */}
          <rect x={ROAD_X2} y={0} width={CITY_W} height={SVG_H} fill="#1e3a5f"/>
          {[[ROAD_X2+4,165,26,175],[ROAD_X2+20,140,20,200],[ROAD_X2+42,155,24,182],[ROAD_X2+56,175,18,170]].map(([x,y,w,h],i) => (
            <g key={`cb${i}`}>
              <rect x={x} y={y} width={w} height={h} fill={`hsl(215,50%,${28+i*7}%)`} rx={2}/>
              {Array.from({length:4}).map((_,j) => <rect key={j} x={x+3+(j%2)*11} y={y+8+Math.floor(j/2)*22} width={7} height={11} fill="rgba(254,240,138,0.55)" rx={1}/>)}
            </g>
          ))}
          <rect x={ROAD_X2} y={SVG_H-22} width={CITY_W} height={22} fill="rgba(0,0,0,0.5)"/>
          <text x={ROAD_X2+CITY_W/2} y={SVG_H-8} textAnchor="middle" fill="white" fontSize={10} fontWeight="bold" fontFamily="monospace">CITY B</text>

          {/* Click hints */}
          {topH > 22 && <text x={ROAD_X1+ROAD_PX/2} y={Math.min(g.zTop-5,16)} textAnchor="middle" fill="rgba(0,0,0,0.38)" fontSize={9} fontFamily="monospace">▼ click top roadside to change ▼</text>}
          {botH > 22  && <text x={ROAD_X1+ROAD_PX/2} y={SVG_H-4}               textAnchor="middle" fill="rgba(0,0,0,0.38)" fontSize={9} fontFamily="monospace">▲ click bottom roadside to change ▲</text>}
          <text x={ROAD_X1+ROAD_PX/2} y={g.medY+MEDIAN_H/2+4} textAnchor="middle" fill="rgba(255,255,255,0.2)" fontSize={8} fontFamily="monospace">click median to change</text>
        </svg>

        {/* Animated car overlay */}
        <canvas ref={canvasRef} width={SVG_W} height={SVG_H}
          style={{ position:"absolute", top:0, left:0, width:"100%", height:"100%", pointerEvents:"none" }}/>

        {popup && <Popup popup={popup} cfg={cfg} apply={apply} onClose={() => setPopup(null)}/>}
      </div>

      {/* Controls */}
      <div style={{ display:"grid", gridTemplateColumns:"repeat(4,1fr)", gap:8, marginTop:10 }}>
        <Ctrl title="SPEED LIMIT (MPH)" icon="⚡">
          <BtnRow opts={[25,35,45,55,65]} cur={cfg.speed} onPick={v => apply("speed",v)}/>
        </Ctrl>
        <Ctrl title="LANES PER DIRECTION" icon="🛣️">
          <BtnRow opts={[1,2,3,4]} cur={cfg.lanes} onPick={v => apply("lanes",v)}/>
        </Ctrl>
        <Ctrl title="LANE WIDTH" icon="↔️">
          <BtnRow opts={["narrow","standard","wide"]} cur={cfg.laneWidth} onPick={v => apply("laneWidth",v)}/>
        </Ctrl>
        <Ctrl title="MEDIAN TYPE" icon="⬜">
          <BtnRow opts={["none","painted","turn_lane","barrier","planted"]}
            labels={["NONE","PAINTED","TURN LANE","BARRIER","PLANTED"]}
            cur={cfg.median} onPick={v => apply("median",v)} small/>
        </Ctrl>
        <Ctrl title="TOP ROADSIDE" icon="🔼">
          <BtnRow opts={["empty","trees","shops"]} emoji={["🏜️","🌲","🏪"]} cur={cfg.roadsideTop} onPick={v => apply("roadsideTop",v)}/>
        </Ctrl>
        <Ctrl title="BOTTOM ROADSIDE" icon="🔽">
          <BtnRow opts={["empty","trees","shops"]} emoji={["🏜️","🌲","🏪"]} cur={cfg.roadsideBottom} onPick={v => apply("roadsideBottom",v)}/>
        </Ctrl>
        <Ctrl title="SHOULDER" icon="🛤️">
          <BtnRow opts={["none","narrow","wide"]} cur={cfg.shoulder} onPick={v => apply("shoulder",v)}/>
        </Ctrl>
        <Ctrl title="RESET" icon="🔄">
          <button onClick={() => { setCfg(DEFAULT_CFG); setPopup(null); }} style={{
            width:"100%", padding:"8px", background:"#7f1d1d", border:"1px solid #991b1b",
            borderRadius:7, color:"white", cursor:"pointer", fontSize:10,
            fontFamily:"'Courier New',monospace", letterSpacing:1, fontWeight:700,
          }}>RESET TO DEFAULT</button>
        </Ctrl>
      </div>

      {/* Legend */}
      <div style={{ display:"flex", gap:12, marginTop:10, padding:"8px 12px", background:"#0f172a", borderRadius:9, flexWrap:"wrap" }}>
        <span style={{ fontSize:9, color:"#475569", letterSpacing:1, alignSelf:"center" }}>NOTE:</span>
        {[
          ["More lanes",    "attract more traffic, not less (induced demand)"],
          ["Higher speed",  "→ exponentially more deadly crashes"],
          ["Shops",         "→ driveway conflicts raise crashes even at lower speeds"],
          ["Barrier median","→ eliminates head-on collisions"],
          ["Turn lane",     "→ reduces blocking; dedicated left-turn space"],
        ].map(([b, r]) => (
          <span key={b} style={{ fontSize:9, color:"#64748b" }}>
            <span style={{ color:"#94a3b8", fontWeight:700 }}>{b}</span> {r}
          </span>
        ))}
      </div>
    </div>
  );
}

// ─── SUB-COMPONENTS ───────────────────────────────────────────────────────────
function BtnRow({ opts, cur, onPick, small, emoji, labels }) {
  return (
    <div style={{ display:"flex", gap:3, flexWrap:"wrap" }}>
      {opts.map((o, i) => (
        <button key={o} onClick={() => onPick(o)} style={{
          flex:1, padding:"6px 2px", border:"none", borderRadius:6, cursor:"pointer",
          background: cur === o ? "#3730a3" : "#1e293b",
          color: cur === o ? "#e0e7ff" : "#64748b",
          fontSize: small ? 8 : 9, fontWeight: cur === o ? 700 : 400,
          fontFamily:"'Courier New',monospace",
          borderBottom: cur === o ? "2px solid #6366f1" : "2px solid transparent",
          transition:"all 0.1s",
        }}>
          {emoji ? `${emoji[i]} ` : ""}
          {labels ? labels[i] : String(o).replace(/_/g," ").toUpperCase()}
        </button>
      ))}
    </div>
  );
}

function Ctrl({ title, icon, children }) {
  return (
    <div style={{ background:"#0f172a", borderRadius:9, padding:"8px 10px", border:"1px solid #1e293b" }}>
      <div style={{ fontSize:8, color:"#475569", marginBottom:7, letterSpacing:1.3 }}>{icon} {title}</div>
      {children}
    </div>
  );
}

function Popup({ popup, cfg, apply, onClose }) {
  const OPTS = {
    roadsideTop: [
      { label:"🏜️  Empty land",       note:"No effect on traffic or safety", val:"empty" },
      { label:"🌲  Tree buffer",       note:"Calms speed slightly · reduces glare · +$400k", val:"trees" },
      { label:"🏪  Commercial shops",  note:"+52% crash risk · driveway curb cuts, signals & turn pockets add cost · +$650k", val:"shops" },
    ],
    roadsideBottom: [
      { label:"🏜️  Empty land",       note:"No effect on traffic or safety", val:"empty" },
      { label:"🌲  Tree buffer",       note:"Calms speed slightly · reduces glare · +$400k", val:"trees" },
      { label:"🏪  Commercial shops",  note:"+52% crash risk · driveway curb cuts, signals & turn pockets add cost · +$650k", val:"shops" },
    ],
    median: [
      { label:"Double yellow lines",  note:"No physical separation · no added cost", val:"none" },
      { label:"🟡  Painted median",   note:"−12% crashes · $50k", val:"painted" },
      { label:"↑↓  Center turn lane", note:"Dedicated left-turn space · −8% crashes · $1.2M · slightly reduces flow speed", val:"turn_lane" },
      { label:"⬛  Concrete barrier", note:"−38% crashes · eliminates head-on collisions · $2M", val:"barrier" },
      { label:"🌿  Planted median",   note:"−30% crashes · visual calming · $1.5M", val:"planted" },
    ],
  };
  const opts = OPTS[popup.type] || [];
  const key = popup.type;
  const W = 262;
  const left = Math.min(popup.x + 14, window.innerWidth - W - 8);
  const top  = Math.min(popup.y - 10, window.innerHeight - 400);
  return (
    <div style={{
      position:"fixed", left, top, background:"#0f172a", border:"1px solid #334155",
      borderRadius:11, padding:12, zIndex:300, width:W,
      boxShadow:"0 16px 48px rgba(0,0,0,0.8)", fontFamily:"'Courier New',monospace",
    }} onClick={e => e.stopPropagation()}>
      <div style={{ fontSize:8, color:"#475569", letterSpacing:2, marginBottom:8, textTransform:"uppercase" }}>
        {popup.type.replace(/([A-Z])/g," $1")}
      </div>
      {opts.map(opt => (
        <button key={opt.val} onClick={() => apply(key, opt.val)} style={{
          display:"block", width:"100%", textAlign:"left", padding:"8px 10px", marginBottom:5,
          background: cfg[key] === opt.val ? "#1e1b4b" : "#1e293b",
          border: cfg[key] === opt.val ? "1px solid #6366f1" : "1px solid #334155",
          borderRadius:7, color:"white", cursor:"pointer", fontSize:11, fontFamily:"'Courier New',monospace",
        }}>
          {opt.label}
          <span style={{ display:"block", fontSize:9, color:"#64748b", marginTop:2 }}>{opt.note}</span>
        </button>
      ))}
      <button onClick={onClose} style={{
        width:"100%", padding:"5px", background:"transparent", border:"1px solid #334155",
        borderRadius:7, color:"#64748b", cursor:"pointer", fontSize:10, marginTop:3,
        fontFamily:"'Courier New',monospace",
      }}>CLOSE</button>
    </div>
  );
}
