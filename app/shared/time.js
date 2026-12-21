/** Pure timer helpers shared by the browser and the tests. */

export function classify(now, endsAt, warningMs) {
  const remaining = endsAt - now;
  if (remaining <= 0) return 'done';
  if (remaining <= warningMs) return 'soon';
  return 'curing';
}

export function formatCountdown(remainingMs) {
  const overdue = remainingMs < 0;
  const totalSeconds = Math.floor(Math.abs(remainingMs) / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const body = [hours, minutes, seconds].map((part) => String(part).padStart(2, '0')).join(':');
  return overdue ? `+${body}` : body;
}

export function formatDuration(durationMs) {
  const totalMinutes = Math.round(Math.abs(durationMs) / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours <= 0) return `${minutes}m`;
  if (minutes === 0) return `${hours}h`;
  return `${hours}h ${String(minutes).padStart(2, '0')}m`;
}

export function formatSpan(durationMs) {
  const abs = Math.abs(durationMs);
  if (abs < 60000) {
    const seconds = Math.max(0, Math.round(abs / 1000));
    return `${seconds}s`;
  }
  return formatDuration(abs);
}

export function formatClock(epochMs) {
  return new Date(epochMs).toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

export function splitTemperature(label) {
  const text = String(label || '');
  const celsiusMatch = text.match(/(-?\d+(?:\.\d+)?)\s*°C/);
  const fahrenheitMatch = text.match(/(-?\d+(?:\.\d+)?)\s*°F/);
  if (!celsiusMatch) return { celsius: text, fahrenheit: '' };
  const celsius = Number(celsiusMatch[1]);
  const fahrenheit = fahrenheitMatch
    ? Math.round(Number(fahrenheitMatch[1]))
    : Math.round((celsius * 9) / 5 + 32);
  return { celsius: `${Math.round(celsius)}°C`, fahrenheit: `${fahrenheit}°F` };
}

export function formatHoursMinutes(durationMs) {
  const totalMinutes = Math.round(Math.abs(durationMs) / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours}:${String(minutes).padStart(2, '0')}`;
}

export function formatDateTime(epochMs) {
  return new Date(epochMs).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function splitDuration(durationMs) {
  const totalMinutes = Math.round(durationMs / 60000);
  return {
    hours: Math.floor(totalMinutes / 60),
    minutes: totalMinutes % 60,
  };
}
