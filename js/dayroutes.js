// js/dayroutes.js — 하루 구간 일괄 조회 · 시작 시각 일괄 배치 보조 (순수 로직 + 주입 가능한 의존성)
//
// v1.6.0
//  · collectRoutePairs: 한 일차의 인접 장소 중 양쪽 좌표가 있는 구간을 순서대로 모은다.
//  · groupRoutePairs: 같은 이동수단(조회 모드)끼리 묶어 Google DirectionsService 웨이포인트 호출 수를 줄인다.
//      (driving/walking 은 최대 24구간=25지점 묶음, transit 은 웨이포인트 제약 때문에 구간별 호출)
//  · runDayRouteBatch: Google 길찾기 우선 → 실패/오프라인/비차량은 기존 폴백(차량 OSRM · 도보 직선 추정 · 그 외 링크 안내).
//      출처(source)와 상태를 구간마다 명확히 남긴다: google-directions / osrm-driving / straight-walk.
//  · planStartTimes: 기준 시작 시각이 있는 첫 항목 + 체류(없으면 60분) + 이동 + 여유로 뒤 유동 항목 시각을 제안.
//      🔒 고정(fixed) 항목과 이미 입력된 시작 시각은 절대 덮어쓰지 않고 보호하며, 충돌은 경고로 남긴다.

import { LEG_MODES } from './schema.js';
import {
  haversineMeters, travelModeForLegMode, isValidTime, parseTime, formatTime,
  effectiveDurationMin, computeStopEndMin,
} from './time.js';

export const BATCH_MAX_LEGS_PER_CALL = 24; // origin + 23 waypoints = 25 지점 (DirectionsService 한도)
export const DEFAULT_STAY_MIN = 60;

/** 한 일차 장소(순서대로) → 좌표가 있는 항목들만 추려 인접 구간 목록을 만든다 */
export function collectRoutePairs(stops = [], legLookup = () => null) {
  const list = (stops || []).filter((s) => s && s.type !== 'note'
    && typeof s.lat === 'number' && Number.isFinite(s.lat)
    && typeof s.lng === 'number' && Number.isFinite(s.lng));
  const pairs = [];
  for (let i = 1; i < list.length; i += 1) {
    const from = list[i - 1];
    const to = list[i];
    const leg = typeof legLookup === 'function' ? legLookup(from.id, to.id) : null;
    const mode = (leg && leg.mode) || 'car';
    // v1.9.2: 항공 구간은 도로 길찾기 대상이 아니다 — 일괄 조회에서 제외한다
    if (mode === 'flight') continue;
    pairs.push({
      fromId: from.id, toId: to.id,
      fromTitle: from.title || from.id, toTitle: to.title || to.id,
      from: { lat: from.lat, lng: from.lng },
      to: { lat: to.lat, lng: to.lng },
      mode,
      travelMode: travelModeForLegMode(mode),
    });
  }
  return pairs;
}

/** 연속된 같은 조회 모드끼리 묶는다 (driving/walking 만 웨이포인트 일괄, transit 은 1구간씩) */
export function groupRoutePairs(pairs = [], maxLegs = BATCH_MAX_LEGS_PER_CALL) {
  const groups = [];
  let cur = null;
  for (const p of pairs || []) {
    const multi = p.travelMode === 'driving' || p.travelMode === 'walking';
    if (!multi || !cur || cur.travelMode !== p.travelMode || cur.pairs.length >= maxLegs) {
      cur = { travelMode: p.travelMode, multi, pairs: [] };
      groups.push(cur);
    }
    cur.pairs.push(p);
  }
  return groups;
}

const roundMin = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.max(1, Math.round(n));
};

function makeUpdate(pair, base, nowIso) {
  return {
    fromId: pair.fromId, toId: pair.toId, mode: pair.mode, travelMode: pair.travelMode,
    durationMin: base.durationMin, roadDistanceM: base.roadDistanceM != null ? Math.round(Number(base.roadDistanceM)) : null,
    source: base.source, status: base.status || `estimated-${pair.travelMode}`,
    geometry: base.geometry || null, computedAt: nowIso,
  };
}

/**
 * 하루치 구간 일괄 조회.
 * @param {object} opts
 * @param {Array} opts.pairs            collectRoutePairs 결과
 * @param {boolean} opts.hasGoogle      Google Maps 길찾기 사용 가능 여부
 * @param {Function} opts.googleMulti   (points[{lat,lng}], travelModeUpper) => {ok, legs:[{distanceM,durationMin,geometry}]}
 * @param {Function} opts.googleSingle  (from, to, travelModeUpper) => {ok, distanceM, durationMin, geometry}
 * @param {Function} opts.osrm          (from, to) => {ok, distanceM, durationMin, geometry, error}
 * @returns {Promise<{updates:Array, failed:Array<{fromId,toId,reason}>, stats:{total,google,osrm,straight,failed}}>}
 */
export async function runDayRouteBatch({
  pairs = [], hasGoogle = false, googleMulti = null, googleSingle = null, osrm = null,
  now = () => new Date().toISOString(), maxLegs = BATCH_MAX_LEGS_PER_CALL,
} = {}) {
  const updates = [];
  const failed = [];
  const stats = { total: pairs.length, google: 0, osrm: 0, straight: 0, failed: 0 };
  const groups = groupRoutePairs(pairs, maxLegs);

  const addFailed = (pair, reason) => { failed.push({ fromId: pair.fromId, toId: pair.toId, reason }); stats.failed += 1; };

  for (const group of groups) {
    if (hasGoogle && group.multi && typeof googleMulti === 'function') {
      const points = [group.pairs[0].from, ...group.pairs.map((p) => p.to)];
      let g = null;
      try { g = await googleMulti(points, group.travelMode.toUpperCase()); } catch (e) { g = null; }
      if (g && g.ok && Array.isArray(g.legs) && g.legs.length === group.pairs.length
        && g.legs.every((lg) => lg && roundMin(lg.durationMin) != null)) {
        const nowIso = now();
        group.pairs.forEach((p, i) => {
          const lg = g.legs[i];
          updates.push(makeUpdate(p, {
            durationMin: roundMin(lg.durationMin),
            roadDistanceM: lg.distanceM != null ? lg.distanceM : null,
            source: 'google-directions', status: `estimated-${p.travelMode}`,
            geometry: Array.isArray(lg.geometry) && lg.geometry.length > 1 ? lg.geometry : [[p.from.lat, p.from.lng], [p.to.lat, p.to.lng]],
          }, nowIso));
          stats.google += 1;
        });
        continue;
      }
    }

    if (group.travelMode === 'transit') {
      for (const p of group.pairs) {
        let ok = false;
        if (hasGoogle && typeof googleSingle === 'function') {
          let g = null;
          try { g = await googleSingle(p.from, p.to, 'TRANSIT'); } catch (e) { g = null; }
          if (g && g.ok && roundMin(g.durationMin) != null) {
            updates.push(makeUpdate(p, {
              durationMin: roundMin(g.durationMin), roadDistanceM: g.distanceM != null ? g.distanceM : null,
              source: 'google-directions', status: 'estimated-transit',
              geometry: Array.isArray(g.geometry) && g.geometry.length > 1 ? g.geometry : [[p.from.lat, p.from.lng], [p.to.lat, p.to.lng]],
            }, now()));
            stats.google += 1;
            ok = true;
          }
        }
        if (!ok) addFailed(p, '대중교통은 Google 길찾기를 사용할 수 있을 때만 일괄 조회돼요 — 🧭 길찾기 링크로 확인하세요.');
      }
      continue;
    }

    // 폴백: 도보 → 직선 추정
    if (group.travelMode === 'walking') {
      const nowIso = now();
      for (const p of group.pairs) {
        const m = haversineMeters(p.from.lat, p.from.lng, p.to.lat, p.to.lng);
        if (m == null) { addFailed(p, '직선거리를 계산할 수 없어요.'); continue; }
        updates.push(makeUpdate(p, {
          durationMin: Math.max(1, Math.round(m / 75)), roadDistanceM: null,
          source: 'straight-walk', status: 'estimated-walk', geometry: null,
        }, nowIso));
        stats.straight += 1;
      }
      continue;
    }

    // 폴백: 차량(driving) → 차량 모드만 OSRM, 택시·셔틀은 길찾기 링크 안내
    for (const p of group.pairs) {
      if (p.mode === 'car' && typeof osrm === 'function') {
        let res = null;
        try { res = await osrm(p.from, p.to); } catch (e) { res = null; }
        if (res && res.ok && roundMin(res.durationMin) != null) {
          updates.push(makeUpdate(p, {
            durationMin: roundMin(res.durationMin),
            roadDistanceM: res.distanceM != null ? res.distanceM : null,
            source: 'osrm-driving', status: 'estimated-driving',
            geometry: Array.isArray(res.geometry) && res.geometry.length > 1 ? res.geometry : null,
          }, now()));
          stats.osrm += 1;
        } else {
          addFailed(p, (res && res.error) || '차량 경로 조회에 실패했어요 — 이동시간을 직접 입력하거나 다시 시도해 주세요.');
        }
      } else {
        const label = (LEG_MODES[p.mode] || LEG_MODES.car).label;
        addFailed(p, `${label}: Google 길찾기를 사용할 수 없어 🧭 길찾기 링크로 확인해야 해요.`);
      }
    }
  }

  return { updates, failed, stats };
}

/**
 * 시작 시각 일괄 배치 미리보기 계산 (저장은 하지 않는다)
 * @param {Array} rows computeItinerary 결과
 * @returns {{ok:boolean, reason:string, anchorStopId:string|null, anchor:object|null, changes:Array, protectedItems:Array, conflicts:string[], warnings:string[], stoppedAt:object|null}}
 */
export function planStartTimes(rows, { defaultDurationMin = DEFAULT_STAY_MIN } = {}) {
  const list = (rows || []).filter((r) => r && r.stop && r.stop.type !== 'note');
  const out = {
    ok: false, reason: '', anchorStopId: null, anchor: null,
    changes: [], protectedItems: [], conflicts: [], warnings: [], stoppedAt: null,
  };
  const stayOf = (stop) => {
    const d = effectiveDurationMin(stop);
    return Number.isFinite(d) && d > 0 ? d : defaultDurationMin;
  };
  const endOf = (startMin, stop) => (isValidTime(stop.endTime) ? computeStopEndMin(startMin, stop) : startMin + stayOf(stop));

  const anchorIdx = list.findIndex((r) => isValidTime(r.stop.startTime));
  if (anchorIdx < 0) {
    out.reason = '기준 시작 시각이 있는 항목이 없어요 — 1번 장소에 시작 시각을 먼저 입력해 주세요.';
    return out;
  }
  out.ok = true;
  const anchorRow = list[anchorIdx];
  const anchorStop = anchorRow.stop;
  const anchorStart = parseTime(anchorStop.startTime);
  out.anchorStopId = anchorStop.id;
  out.anchor = { id: anchorStop.id, title: anchorStop.title || '', startTime: anchorStop.startTime };

  let prevStop = anchorStop;
  let cursorEnd = endOf(anchorStart, anchorStop);

  for (let i = anchorIdx + 1; i < list.length; i += 1) {
    const row = list[i];
    const s = row.stop;
    if (row.travelMin == null) {
      out.stoppedAt = { id: s.id, title: s.title || '', reason: '이동시간 미확인' };
      out.warnings.push(`이동시간 미확인 구간(${prevStop.title || prevStop.id} → ${s.title || s.id})이 있어 여기부터는 계산하지 않았어요. 구간 이동시간을 먼저 조회·입력해 주세요.`);
      break;
    }
    // v1.9.2: 항공 구간은 비행시간이 앞의 항공 일정(출발~도착) 안에 들어 있어 다시 더하지 않는다
    const travel = row.leg && row.leg.mode === 'flight' ? 0 : (Number(row.travelMin) || 0);
    const buffer = Number(prevStop.bufferMin) || 0;
    const arrive = cursorEnd + travel + buffer;

    if (s.fixed) {
      const fixedStart = isValidTime(s.startTime) ? parseTime(s.startTime) : null;
      out.protectedItems.push({ id: s.id, title: s.title || '', reason: '고정', startTime: s.startTime || '' });
      if (fixedStart != null) {
        if (arrive > fixedStart) out.conflicts.push(`고정 일정 '${s.title || s.id}'(${s.startTime})보다 ${arrive - fixedStart}분 늦게 도착 예정이에요 — 시각은 그대로 두고 계산만 이어갑니다.`);
        cursorEnd = endOf(Math.max(arrive, fixedStart), s);
      } else {
        out.warnings.push(`고정 일정 '${s.title || s.id}'에 시작 시각이 없어 비워 두었어요 — 도착 예상 ${formatTime(((arrive % 1440) + 1440) % 1440)} 기준으로 뒤를 계산했습니다.`);
        cursorEnd = endOf(arrive, s);
      }
      prevStop = s;
      continue;
    }

    if (isValidTime(s.startTime)) {
      const fixedStart = parseTime(s.startTime);
      out.protectedItems.push({ id: s.id, title: s.title || '', reason: '이미 입력한 시각', startTime: s.startTime });
      if (arrive > fixedStart) out.conflicts.push(`'${s.title || s.id}'에 이미 입력한 시각(${s.startTime})보다 ${arrive - fixedStart}분 늦게 도착 예정이에요 — 입력 시각은 그대로 두고 계산만 이어갑니다.`);
      cursorEnd = endOf(Math.max(arrive, fixedStart), s);
      prevStop = s;
      continue;
    }

    const dayOffset = Math.floor(arrive / 1440);
    const to = formatTime(((arrive % 1440) + 1440) % 1440);
    const stay = stayOf(s);
    const newEnd = isValidTime(s.endTime) ? formatTime((((arrive + stay) % 1440) + 1440) % 1440) : '';
    out.changes.push({ id: s.id, title: s.title || '', from: '', to, dayOffset, endTime: newEnd, arriveMin: arrive });
    cursorEnd = arrive + stay;
    prevStop = s;
  }
  return out;
}
