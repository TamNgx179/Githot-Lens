import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

// Opt-in, read-only Android acceptance. The owner operates permission Settings manually.
// No grant/revoke, clock change, broadcast injection, event write, private file or token access.
const mode = process.env.LENS_REMINDER_ACCEPTANCE;
const adb = process.env.ADB || 'adb';
const serial = process.env.ANDROID_SERIAL;
const pkg = 'com.githotlens.app';
const shell = (...args) => execFileSync(adb, [...(serial ? ['-s', serial] : []), 'shell', ...args],
  { encoding: 'utf8', windowsHide: true, timeout: 15000, maxBuffer: 8 * 1024 * 1024 });

function sample() {
  const id = process.env.LENS_REMINDER_EVENT_ID;
  assert.match(id || '', /^\d{1,18}$/, 'Supply the explicitly approved QA event ID');
  const event = shell('content', 'query', '--uri', 'content://com.android.calendar/events',
    '--projection', '_id:title:dtstart:dtend:calendar_id', '--where', `_id=${id}`);
  assert.match(event, /title=QA W8 /, 'Only a Week8 synthetic sample may be probed');
  const begin = Number(/dtstart=(\d+)/.exec(event)?.[1]);
  const end = Number(/dtend=(\d+)/.exec(event)?.[1]);
  assert(Number.isSafeInteger(begin) && end > begin, 'QA event must have valid bounds');
  const reminder = shell('content', 'query', '--uri', 'content://com.android.calendar/reminders',
    '--projection', 'event_id:minutes:method', '--where', `event_id=${id}`);
  assert.equal((reminder.match(/Row:/g) || []).length, 1, 'Sample must have exactly one reminder');
  const minutes = Number(/minutes=(\d+)/.exec(reminder)?.[1]);
  assert(Number.isInteger(minutes) && minutes >= 0 && minutes <= 10080);
  assert.match(reminder, /method=1\b/);
  const permissions = shell('dumpsys', 'package', pkg);
  for (const permission of ['READ_CALENDAR', 'POST_NOTIFICATIONS'])
    assert.match(permissions, new RegExp(`android\\.permission\\.${permission}: granted=true`), `${permission} must be granted by the owner`);
  return { id, begin, end, deadline: begin - minutes * 60000, minutes };
}

function records(item) {
  return shell('dumpsys', 'notification').split('\n').filter(line =>
    line.includes('NotificationRecord') && line.includes(`pkg=${pkg}`) &&
    line.includes(`tag=lens-calendar:${item.id}:${item.begin}`));
}

test('LOCAL reminder alarm is restored after returning from permission Settings on any tab',
  { skip: mode !== 'alarm' }, () => {
    const item = sample();
    assert(item.deadline > Date.now() + 5000, 'Prepare a future deadline before the manual permission round-trip');
    assert.match(shell('dumpsys', 'activity', 'activities'), new RegExp(`topResumedActivity=.*${pkg.replaceAll('.', '\\.')}\\/`), 'Return to Lens before checking recovery');
    const dump = shell('dumpsys', 'alarm');
    // Bound to the live pending inventory. Alarm Stats / delivery history are not scheduling proof.
    const inventory = /^\s*\d+ pending alarms:[ \t]*\r?\n([\s\S]*?)(?=^[ \t]*Pending user blocked background alarms:)/m.exec(dump)?.[1];
    assert(inventory, 'Unrecognized Android pending-alarm format; do not accept history as a pending alarm');
    const pending = inventory.split(/\r?\n(?=[ \t]*(?:RTC_WAKEUP|RTC|ELAPSED_WAKEUP|ELAPSED)\s+#\d+: Alarm\{)/);
    assert(pending.some(block => block.includes(pkg) && block.includes('expo.modules.lenscalendar.LOCAL_REMINDER') && block.includes(String(item.deadline))),
      'No pending LOCAL_REMINDER alarm matches this QA event deadline after resume');
    console.log(`LOCAL_RESUME_ALARM_PASS event=${item.id} minutes=${item.minutes} deadline=${item.deadline}`);
  });

test('LOCAL notification arrives at the real deadline while Lens is outside the foreground',
  { skip: mode !== 'delivery', timeout: 6 * 60000 }, async () => {
    const item = sample();
    assert(item.deadline > Date.now() + 3000 && item.deadline < Date.now() + 5 * 60000,
      'Start monitoring 3 seconds to 5 minutes before the approved reminder deadline');
    const deviceNow = Number(shell('date', '+%s').trim()) * 1000;
    assert(Math.abs(deviceNow - Date.now()) < 5000, 'Host/device clock mismatch; do not change clocks to fake acceptance');
    assert.equal(records(item).length, 0, 'This QA occurrence was already posted');
    const foreground = new RegExp(`topResumedActivity=.*${pkg.replaceAll('.', '\\.')}\\/`);
    while (Date.now() < item.deadline + 60000) {
      assert.doesNotMatch(shell('dumpsys', 'activity', 'activities'), foreground, 'Keep Lens outside the foreground during monitoring');
      const count = records(item).length;
      assert(count <= 1, 'Duplicate notifications for one occurrence');
      if (count) {
        assert(Date.now() >= item.deadline, 'Notification was posted before the actual reminder time');
        console.log(`LOCAL_WALL_CLOCK_PASS event=${item.id} deadline=${item.deadline} observed=${Date.now()} background=true count=1`);
        return;
      }
      await delay(1000);
    }
    assert.fail('No matching LOCAL notification within 60 seconds of its actual deadline');
  });
