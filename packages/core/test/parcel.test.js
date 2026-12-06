// Whether a box can be sent, and to whom.
//
// Gaurav's decision of 06-12-2026: the treating dentist receives the parcel.
// So the delivery address is the clinic, and these are the checks that say
// the portal knows enough about that clinic to put a box in a van.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  deliveryAddress, mayShip, parcelSize, PACKAGING, PACKAGING_TYPES, STATES, UNMEASURED,
} from '../src/index.js';

const dentist = {
  name: 'Dr. A. Rao',
  clinic: 'Rao Dental Care',
  clinic_address: '12 Linking Road, Bandra West',
  city: 'Mumbai',
  clinic_state: 'Maharashtra',
  pin_code: '400050',
  mobile: '9820000000',
  email: 'sample@example.com',
};

const box = { packaging_type: 'standard', weight_grams: 620 };

// --- the list itself ------------------------------------------------------

test('every state and union territory is there', () => {
  assert.equal(STATES.length, 36);
  assert.ok(STATES.includes('Maharashtra'));
  assert.ok(STATES.includes('Ladakh'));
  assert.ok(STATES.includes('Puducherry'));
});

test('the old names are not, because a courier matches on the string', () => {
  for (const wrong of ['Orissa', 'Pondicherry', 'Uttaranchal', 'Madras']) {
    assert.ok(!STATES.includes(wrong), wrong);
  }
});

test('no state is listed twice', () => {
  assert.equal(new Set(STATES).size, STATES.length);
});

// --- the address ----------------------------------------------------------

test('a complete clinic is an address a courier can run on', () => {
  const a = deliveryAddress(dentist);
  assert.equal(a.ok, true);
  assert.deepEqual(a.missing, []);
  assert.equal(a.to.state, 'Maharashtra');
  assert.equal(a.to.country, 'India');
});

test('it says which lines are blank rather than refusing to answer', () => {
  // A half-filled dentist is an ordinary state of affairs on the day one is
  // created. The screen should name the empty boxes.
  const a = deliveryAddress({ ...dentist, pin_code: null, mobile: null });
  assert.equal(a.ok, false);
  assert.deepEqual(a.missing.sort(), ['mobile', 'pin_code']);
});

test('a pin code that is not six digits is missing, not present', () => {
  for (const bad of ['4005', '4000501', '0400 50', 'abc123', '040050']) {
    const a = deliveryAddress({ ...dentist, pin_code: bad });
    assert.ok(a.missing.includes('pin_code'), `${bad} was accepted`);
  }
});

test('a real pin code with a leading digit of zero is not a thing', () => {
  // No Indian pin code starts with 0. One that does is a number that lost
  // its first digit somewhere, which is worth catching here.
  assert.ok(deliveryAddress({ ...dentist, pin_code: '040050' }).missing.includes('pin_code'));
});

test('a state that is not on the list is missing', () => {
  assert.ok(deliveryAddress({ ...dentist, clinic_state: 'Orissa' }).missing.includes('state'));
});

test('a clinic with no name is still an address', () => {
  // A parcel finds a door by its address. Plenty of practices have no name
  // worth printing, and refusing to ship over that would be absurd.
  const a = deliveryAddress({ ...dentist, clinic: null });
  assert.equal(a.ok, true);
});

test('no dentist at all is handled, not thrown', () => {
  assert.equal(deliveryAddress(null).ok, false);
  assert.equal(deliveryAddress(undefined).to, null);
});

// --- the box --------------------------------------------------------------

test('the packaging types are the ones the model allows', () => {
  assert.deepEqual(PACKAGING_TYPES, Object.keys(PACKAGING));
  assert.ok(PACKAGING_TYPES.includes('standard'));
});

test('nobody has measured the boxes yet, and the portal knows it', () => {
  // When Manthan supplies the three numbers per type this list empties and
  // the refusal below stops firing. Until then it is better that the portal
  // says so than that it invents a size and charges freight on it.
  assert.deepEqual(UNMEASURED, PACKAGING_TYPES);
  assert.equal(parcelSize('standard'), null);
});

test('an unmeasured box cannot be shipped, and the refusal says why', () => {
  const r = mayShip({ box, dentist });
  assert.equal(r.ok, false);
  assert.match(r.reason, /measured/i);
  assert.match(r.reason, /length, breadth and height/i);
  // Not a failed condition — a number nobody has supplied. The same shape
  // as the signing fee, and the route answers differently for each.
  assert.equal(r.code, 'UNDECIDED');
});

test('a box of a kind that does not exist cannot be shipped', () => {
  const r = mayShip({ box: { packaging_type: 'crate', weight_grams: 600 }, dentist });
  assert.equal(r.ok, false);
});

test('no box is not a crash', () => {
  assert.equal(mayShip({}).ok, false);
  assert.equal(mayShip().ok, false);
});

// --- once the boxes have been measured ------------------------------------
//
// Proved against a measured type, so these checks are ready the day the
// numbers arrive rather than written afterwards. Measuring a box must not
// be the thing that first exercises this path.

const measured = (cm = { length: 25, breadth: 20, height: 10 }) => {
  const was = PACKAGING.standard.cm;
  PACKAGING.standard.cm = cm;
  return () => { PACKAGING.standard.cm = was; };
};

test('a measured box, weighed, to a complete clinic, may be sent', () => {
  const undo = measured();
  try {
    const r = mayShip({ box, dentist });
    assert.equal(r.ok, true);
    assert.equal(r.note.parcel.length, 25);
    assert.equal(r.note.parcel.weight_grams, 620);
    assert.equal(r.note.to.pin_code, '400050');
    assert.equal(r.note.to.state, 'Maharashtra');
  } finally { undo(); }
});

test('a measured box that was never weighed may not', () => {
  const undo = measured();
  try {
    const r = mayShip({ box: { ...box, weight_grams: null }, dentist });
    assert.equal(r.ok, false);
    assert.match(r.reason, /weighed/i);
  } finally { undo(); }
});

test('a clinic with no pin code is named in the refusal, in words', () => {
  const undo = measured();
  try {
    const r = mayShip({ box, dentist: { ...dentist, pin_code: null } });
    assert.equal(r.ok, false);
    assert.match(r.reason, /treating dentist/i);
    assert.match(r.reason, /six-digit pin code/i);
    // Not a field name. The person reading it has to go and fill the box in.
    assert.ok(!/pin_code/.test(r.reason), r.reason);
  } finally { undo(); }
});

test('two missing lines read as a sentence, not a list', () => {
  const undo = measured();
  try {
    const r = mayShip({ box, dentist: { ...dentist, pin_code: null, clinic_state: null } });
    assert.match(r.reason, / and /);
    assert.ok(!/,\s*$/.test(r.reason));
  } finally { undo(); }
});
