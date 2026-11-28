import test from 'node:test';
import assert from 'node:assert/strict';
import { meetingLinkAllowed } from '../src/lib/product/meeting-links';

test('meeting links accept only https links to the approved providers', () => {
  for (const ok of ['https://zoom.us/j/123456789?pwd=abc', 'https://us02web.zoom.us/j/1', 'https://teams.microsoft.com/l/meetup-join/abc', 'https://meet.google.com/abc-defg-hij'])
    assert.equal(meetingLinkAllowed(ok), true, ok);
  for (const bad of ['http://zoom.us/j/1', 'https://evil.example/j/1', 'https://zoom.us.evil.example/j/1', 'https://zoom.us@evil.example/j/1', 'https://user:pw@zoom.us/j/1',
    'https://evilzoom.us/j/1', 'https://zoom.us:8443/j/1', 'https://zoom.us/j/1 2', 'javascript:alert(1)', '', 'https://zoom.us'])
    assert.equal(meetingLinkAllowed(bad), false, bad);
});
