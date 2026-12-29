// js/time.js — 시간·거리 계산 엔진 (순수 함수 모음, DOM/저장소 의존 없음)
//
// 핵심 공식 (DEV_PLAN v1.1 §9.1)
//   다음 도착 예상 = 출발(계획 또는 실제) + 체류(duration) + 이동(travel) + 여유(buffer)
//   비교 대상   = 앞 일정 종료 시각이 아니라 "다음 fixed 예약의 시작 시각"
// 예) 09:00 시작 · 30분 체류 · 45분 이동 · 15분 여유 → 10:30 도착. 다음 10:00 고정 → 30분 지연 경고.

export const TZ_OFFSET_MIN = Object.freeze({
  'Asia/Seoul': 540,     // UTC+9 (KST)
  'Asia/Makassar': 480,  // UTC+8 (WITA, 발리)
});
export const TZ_ABBR = Object.freeze({ 'Asia/Seoul': 'KST', 'Asia/Makassar': 'WITA' });
export const TIGHT_MINUTES = 10; // 이 값 이하로 남으면 '촉박'

const pad2 = (n) => String(n).padStart(2, '0');

// ---------- 시각 문자열 ----------

export function isValidTime(v) {
  return typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
}

export function parseTime(v) {
  if (!isValidTime(v)) return null;
  const [h, m] = v.split(':').map(Number);
  return h * 60 + m;
}

/** 분 단위(0 이상, 1440 초과 가능) → { text:'HH:MM', dayOffset, crossesMidnight } */
export function formatTimeParts(min) {
  if (min == null || !Number.isFinite(min)) return { text: '', dayOffset: 0, crossesMidnight: false };
  const dayOffset = Math.floor(min / 1440);
  const m = ((min % 1440) + 1440) % 1440;
  const text = `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`;
  return { text, dayOffset, crossesMidnight: dayOffset > 0 };
}

export function formatTime(min) {
  return formatTimeParts(min).text;
}

/** 자정 통과 표기용: '00:30', dayOffset 1 → suffix '+1일' */
export function formatTimeWithDay(min) {
  const p = formatTimeParts(min);
  return { text: p.text, dayOffset: p.dayOffset, suffix: p.dayOffset > 0 ? `+${p.dayOffset}일` : '', crossesMidnight: p.crossesMidnight };
}

/** 직접 입력한 종료 시각(endTime, 'HH:MM')을 분으로 (없으면 null) */
export function explicitEndMin(stop) {
  if (!stop || !isValidTime(stop.endTime)) return null;
  return parseTime(stop.endTime);
}

/**
 * 종료 시각(분) 계산.
 *  · 직접 입력한 endTime 이 있으면 그 시각(시작보다 빠르면 자정을 넘긴 것으로 보고 +1440)
 *  · 없으면 시작 + 체류(durationMin) 자동 계산
 *  · 시작 시각(startMin)이 없으면 null
 */
export function computeStopEndMin(startMin, stop) {
  if (startMin == null || !Number.isFinite(startMin)) return null;
  if (stop && isValidTime(stop.endTime)) {
    let e = parseTime(stop.endTime);
    while (e < startMin) e += 1440;
    return e;
  }
  const d = Number(stop && stop.durationMin);
  return startMin + (Number.isFinite(d) ? d : 0);
}

/**
 * 체류 시간(분). 시작·종료 시각이 모두 직접 입력돼 있으면 '종료 − 시작'(자정 넘김 허용),
 * 아니면 durationMin. 일정표·시간 기둥·자동 밀기가 모두 같은 기준을 쓰도록 여기서 통일한다.
 */
export function effectiveDurationMin(stop) {
  if (stop && isValidTime(stop.startTime) && isValidTime(stop.endTime)) {
    const s = parseTime(stop.startTime);
    let e = parseTime(stop.endTime);
    if (e < s) e += 1440;
    return e - s;
  }
  const d = Number(stop && stop.durationMin);
  return Number.isFinite(d) ? d : 0;
}

export function formatDuration(min) {
  if (min == null || !Number.isFinite(min)) return '';
  const sign = min < 0 ? '-' : '';
  const abs = Math.abs(Math.round(min));
  if (abs < 60) return `${sign}${abs}분`;
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  if (h >= 24) {
    const d = Math.floor(h / 24);
    const rh = h % 24;
    return `${sign}${d}일 ${rh}시간${m ? ` ${m}분` : ''}`;
  }
  return m ? `${sign}${h}시간 ${m}분` : `${sign}${h}시간`;
}

// ---------- 시간대 ----------

export function tzOffsetMin(tz) {
  if (Object.prototype.hasOwnProperty.call(TZ_OFFSET_MIN, tz)) return TZ_OFFSET_MIN[tz];
  // 알 수 없는 시간대는 UTC로 취급 (앱은 Asia/Seoul·Asia/Makassar만 사용)
  return 0;
}

export function tzOffsetString(tz) {
  const off = tzOffsetMin(tz);
  const sign = off < 0 ? '-' : '+';
  const abs = Math.abs(off);
  return `${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`;
}

export function tzAbbr(tz) {
  return TZ_ABBR[tz] || tz || '';
}

/** 주어진 시각(date)을 지정 시간대의 달력 값으로 변환 */
export function nowInTz(tz, date = new Date()) {
  const off = tzOffsetMin(tz);
  const d = new Date(date.getTime() + off * 60000);
  const dateStr = `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
  const hh = d.getUTCHours();
  const mm = d.getUTCMinutes();
  return {
    date: dateStr,
    time: `${pad2(hh)}:${pad2(mm)}`,
    minutes: hh * 60 + mm,
    weekday: d.getUTCDay(),
    iso: `${dateStr}T${pad2(hh)}:${pad2(mm)}:${pad2(d.getUTCSeconds())}${tzOffsetString(tz)}`,
  };
}

/** ISO 문자열/Date → 지정 시간대 'YYYY-MM-DD HH:MM' */
export function formatDateTimeInTz(value, tz, withAbbr = false) {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const p = nowInTz(tz, d);
  return `${p.date} ${p.time}${withAbbr ? ` ${tzAbbr(tz)}` : ''}`;
}

export function formatDateInTz(value, tz) {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return nowInTz(tz, d).date;
}

/** 현재 시각을 KST(+09:00) 오프셋 ISO 문자열로 (기록용) */
export function isoNow(date = new Date(), tz = 'Asia/Seoul') {
  return nowInTz(tz, date).iso;
}

// ---------- 날짜(달력) 문자열 ----------

export function isValidDateStr(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = v.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function addDays(dateStr, n) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + n));
  return dt.toISOString().slice(0, 10);
}

export function diffDays(fromDateStr, toDateStr) {
  const a = Date.UTC(...String(fromDateStr).split('-').map((v, i) => (i === 1 ? Number(v) - 1 : Number(v))));
  const b = Date.UTC(...String(toDateStr).split('-').map((v, i) => (i === 1 ? Number(v) - 1 : Number(v))));
  return Math.round((b - a) / 86400000);
}

const WEEKDAY_KO = ['일', '월', '화', '수', '목', '금', '토'];

export function weekdayKo(dateStr) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  return WEEKDAY_KO[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

/** '2027-01-20' → '1.20(수)' */
export function formatDateKo(dateStr) {
  if (!dateStr) return '';
  const [, m, d] = String(dateStr).split('-').map(Number);
  if (!m || !d) return dateStr;
  return `${m}.${d}(${weekdayKo(dateStr)})`;
}

/** '2027-01-20' → '1.20' */
export function formatMonthDay(dateStr) {
  if (!dateStr) return '';
  const [, m, d] = String(dateStr).split('-').map(Number);
  return m && d ? `${m}.${d}` : dateStr;
}

// ---------- 거리 (Haversine) ----------

const EARTH_RADIUS_M = 6371008.8;

export function isValidLat(v) { return typeof v === 'number' && Number.isFinite(v) && v >= -90 && v <= 90; }
export function isValidLng(v) { return typeof v === 'number' && Number.isFinite(v) && v >= -180 && v <= 180; }

export function hasCoords(p) {
  return !!p && isValidLat(p.lat) && isValidLng(p.lng);
}

/** 두 좌표 사이 직선거리(m). 좌표가 없으면 null */
export function haversineMeters(lat1, lng1, lat2, lng2) {
  if (![lat1, lng1, lat2, lng2].every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a))));
}

export function formatDistance(m) {
  if (m == null || !Number.isFinite(m)) return '';
  if (m < 1000) return `${Math.round(m)}m`;
  if (m < 10000) return `${(m / 1000).toFixed(1)}km`;
  return `${Math.round(m / 1000)}km`;
}

// ---------- 도착 예상 · 충돌 판정 ----------

/**
 * 다음 도착 예상 = 출발 + 체류 + 이동 + 여유
 * travelMin이 null(미확인)이면 arriveMin=null (도착 예상 미확인)
 */
export function computeArrival(startMin, durationMin = 0, travelMin = null, bufferMin = 0) {
  if (startMin == null) {
    return { ok: false, arriveMin: null, unknownTravel: travelMin == null, dayOffset: 0, crossesMidnight: false };
  }
  const knownPartMin = startMin + (Number(durationMin) || 0) + (Number(bufferMin) || 0);
  if (travelMin == null) {
    return { ok: false, arriveMin: null, knownPartMin, unknownTravel: true, dayOffset: 0, crossesMidnight: false };
  }
  const arriveMin = knownPartMin + (Number(travelMin) || 0);
  const dayOffset = Math.floor(arriveMin / 1440);
  return { ok: true, arriveMin, knownPartMin, unknownTravel: false, dayOffset, crossesMidnight: arriveMin >= 1440 };
}

/**
 * 고정/유연 항목의 시작 시각(startMin) vs 도착 예상(arriveMin) 비교
 * arriveMin == null → 미확인
 */
export function compareToFixed(arriveMin, fixedStartMin) {
  if (fixedStartMin == null) return null;
  if (arriveMin == null) return { type: 'unknown', minutes: null, message: '이동시간 미확인 — 직접 입력 필요' };
  const diff = fixedStartMin - arriveMin; // 양수 = 여유, 음수 = 지연
  if (diff < 0) return { type: 'delay', minutes: -diff, message: `${-diff}분 지연 경고` };
  if (diff <= TIGHT_MINUTES) return { type: 'tight', minutes: diff, message: `여유 ${diff}분 (촉박)` };
  return { type: 'ok', minutes: diff, message: `여유 ${diff}분` };
}

/**
 * 채택안의 장소 목록(정렬된 stop만, 메모 제외)으로 타임라인 계산
 *
 * @param {Array} stops  type==='stop' 인 항목을 order 순으로 정렬한 배열
 * @param {(fromId:string, toId:string) => object|null} legLookup  인접 구간 leg 반환
 * @returns {Array} rows
 *   row = { stop, number, index, leg, travelMin, travelUnknown, straightM,
 *           plannedStartMin, startMin, arriveFromPrevMin, arriveFromPrevUnknown, arriveMin,
 *           dayOffset, crossesMidnight, conflict, endMin }
 */
export function computeItinerary(stops, legLookup = () => null) {
  const rows = [];
  let prev = null;
  let number = 0;

  for (const stop of stops || []) {
    if (!stop || stop.type === 'note') continue;
    number += 1;
    const leg = prev ? legLookup(prev.stop.id, stop.id) : null;

    // 이동 시간: 경로 조회 결과·수동 입력만 신뢰. 다른 이동수단에 차량 값을 재사용하지 않는다.
    let travelMin = null;
    if (prev) {
      if (legDurationUsable(leg, leg?.mode || 'car')) travelMin = leg.durationMin;
    } else {
      travelMin = 0; // 첫 장소는 앞 구간 없음
    }
    const travelUnknown = !!prev && travelMin == null;

    const straightM = prev ? haversineMeters(prev.stop.lat, prev.stop.lng, stop.lat, stop.lng) : null;

    // 체류 시간: 시작·종료 시각이 모두 있으면 종료−시작, 아니면 durationMin
    const duration = effectiveDurationMin(stop);
    // 여유(buffer)는 "앞 장소를 마친 뒤 다음 장소로 넘어가기 전의 여유"로 앞 장소 값 사용
    const bufferBefore = prev ? (Number(prev.stop.bufferMin) || 0) : 0;

    const hasStart = isValidTime(stop.startTime);
    const fixedStart = hasStart ? parseTime(stop.startTime) : null;

    // 앞 장소(실제 시작 기준)를 마치고 이동 + 여유를 더한 "이 장소 도착 예상"
    let arriveFromPrevMin = null;
    if (prev) {
      if (prev.startMin != null && !travelUnknown) {
        // v1.9.2: 항공 구간(flight) — 비행시간은 앞의 항공 일정(출발~도착) 안에 이미 들어 있으므로
        //   앞 일정 종료 → 이 장소 도착 예상에는 비행시간을 다시 더하지 않는다(탑승 전 여유만 비교).
        const travelForArrive = leg && leg.mode === 'flight' ? 0 : travelMin;
        arriveFromPrevMin = prev.startMin + effectiveDurationMin(prev.stop) + travelForArrive + bufferBefore;
      }
    }

    let plannedStartMin = null;
    let startMin = null;
    let conflict = null;

    if (fixedStart != null) {
      plannedStartMin = fixedStart;
      if (prev) {
        conflict = compareToFixed(arriveFromPrevMin, fixedStart);
        if (arriveFromPrevMin != null && arriveFromPrevMin > fixedStart) {
          startMin = arriveFromPrevMin; // 지연되면 실제 시작은 도착 후
        } else {
          startMin = fixedStart;
        }
        if (stop.fixed && conflict) {
          // 고정 예약은 지연 폭을 그대로 경고로 남긴다 (예: "30분 지연 경고")
        } else if (!stop.fixed && conflict && conflict.type === 'delay') {
          conflict = { ...conflict, type: 'pushed', message: `계획보다 ${conflict.minutes}분 밀림` };
        } else if (!stop.fixed && conflict && conflict.type === 'tight' && conflict.minutes === 0) {
          // 자동 밀기 등으로 '도착 예상 = 시작 시각'에 딱 맞춘 유동 일정은 촉박 경고를 띄우지 않는다
          conflict = { type: 'ok', minutes: 0, message: '여유 0분' };
        }
      } else {
        startMin = fixedStart;
      }
    } else if (prev) {
      // 시작 시각이 없는 유동 항목: 앞 도착 예상에서 바로 이어짐
      if (arriveFromPrevMin != null) {
        plannedStartMin = arriveFromPrevMin;
        startMin = arriveFromPrevMin;
      }
    }

    const arriveMin = startMin != null ? startMin + duration : null;
    const dayOffset = arriveMin != null ? Math.floor(arriveMin / 1440) : 0;

    const row = {
      stop,
      number,
      index: rows.length,
      leg,
      travelMin,
      travelUnknown,
      // 항공 구간 행: 비행기 출발 시각(앞 항공 일정의 시작 시각) — depart-by 표시에 쓴다
      flightDepartMin: prev && leg && leg.mode === 'flight' ? (prev.plannedStartMin ?? prev.startMin) : null,
      bufferBefore,
      straightM,
      plannedStartMin,
      startMin,
      arriveFromPrevMin,
      arriveFromPrevUnknown: !!prev && arriveFromPrevMin == null,
      arriveMin,
      dayOffset,
      crossesMidnight: arriveMin != null && arriveMin >= 1440,
      conflict,
      endMin: arriveMin,
    };
    rows.push(row);
    prev = row;
  }
  return rows;
}

/** 다음 고정 예약까지의 여유(양수) 또는 지연(음수). arriveMin 미확인 → status 'unknown' */
export function slackToFixed(arriveMin, fixedStartMin) {
  const c = compareToFixed(arriveMin, fixedStartMin);
  if (!c) return { status: 'none', slackMin: null, message: '' };
  return { status: c.type === 'delay' ? 'delay' : c.type === 'unknown' ? 'unknown' : 'ok', slackMin: c.minutes, message: c.message };
}

/**
 * 출발해야 할 시각(depart-by) = 도착 목표 시각 − 이동 − 여유
 * 이동시간이 미확인이면 departMin=null
 */
export function computeDepartBy(targetStartMin, travelMin, bufferMin = 0) {
  if (targetStartMin == null) return { departMin: null, unknown: true, unknownTravel: travelMin == null };
  if (travelMin == null) return { departMin: null, unknown: true, unknownTravel: true };
  return { departMin: targetStartMin - (Number(travelMin) || 0) - (Number(bufferMin) || 0), unknown: false, unknownTravel: false };
}

/** 타임라인 rows에서 rows[index]의 앞 구간 정보로 depart-by 계산 */
export function departByForRow(row) {
  if (!row) return { departMin: null, unknown: true };
  if (row.index === 0) {
    return { departMin: row.plannedStartMin ?? null, unknown: row.plannedStartMin == null, firstStop: true };
  }
  // v1.9.2: 항공 구간 행은 '도착' 시각이 행의 시작 시각 — 출발 시각은 앞 항공 일정의 시작 시각
  if (row.leg && row.leg.mode === 'flight' && row.flightDepartMin != null) {
    return { departMin: row.flightDepartMin, unknown: false, flight: true, arriveMin: row.plannedStartMin };
  }
  // 여유(buffer)는 앞 장소의 bufferMin (도착 예상 계산과 같은 기준)
  const bufferMin = row.bufferBefore != null ? row.bufferBefore : (Number(row.stop.bufferMin) || 0);
  return computeDepartBy(row.plannedStartMin, row.travelMin, bufferMin);
}

// ---------- 이동수단 · 경로 조회 결과 사용 가능 판정 ----------

/** 이동수단 → 길찾기 조회 모드 (driving / walking / transit). 항공(flight)은 도로 길찾기를 조회하지 않는다. */
export function travelModeForLegMode(mode) {
  const m = mode || 'car';
  if (m === 'walk') return 'walking';
  if (m === 'transit') return 'transit';
  if (m === 'flight') return 'flight';
  return 'driving';
}

/** 자동 계산으로 채워진 구간 값인가 (수동 입력·미확인과 구분) */
export function isComputedLegSource(source) {
  return source === 'osrm-driving' || source === 'google-directions' || source === 'straight-walk';
}

/**
 * leg.durationMin 을 현재 이동수단에 그대로 써도 되는가.
 *  · osrm-driving 은 차량(car) 전용
 *  · straight-walk 은 도보(walk) 전용
 *  · google-directions 는 조회 당시 travelMode 와 현재 이동수단의 조회 모드가 같을 때만
 */
export function legDurationUsable(leg, mode) {
  if (!leg || typeof leg.durationMin !== 'number' || !Number.isFinite(leg.durationMin)) return false;
  const m = mode || leg.mode || 'car';
  const src = leg.source || 'manual';
  if (src === 'osrm-driving' && m !== 'car') return false;
  if (src === 'straight-walk' && m !== 'walk') return false;
  // v1.9.2: 항공은 직접 입력(manual)만 인정 — 도로 길찾기·OSRM·도보 추정 값을 재사용하지 않는다
  if (m === 'flight') return src === 'manual';
  if (src === 'google-directions' && leg.travelMode && leg.travelMode !== travelModeForLegMode(m)) return false;
  return true;
}

/** 0m 중복 후보(재방문일 수 있음 — 자동 삭제 금지) 판정 */
export function isZeroMeterDuplicate(row) {
  return !!row && row.straightM != null && row.straightM <= 1;
}
