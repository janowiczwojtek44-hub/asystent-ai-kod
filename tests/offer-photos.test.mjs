import assert from "node:assert/strict";
import test from "node:test";
import { fitInto, jpegSize, MAX_PHOTOS, photoFile, photoHref, photoPath, photoPaths, PHOTO_SIZES } from "../src/lib/booking/photos.mjs";

const ID = "0f8fad5b-d9cb-469f-a165-70867728950e", ORG = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
/** Najmniejszy plik, który udaje JPG: nagłówek, segment do pominięcia i ramka z wymiarami. */
const jpeg = (width, height, frame = 0xc0) => Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x4a, 0x46, 0xff, 0xc4, 0x00, 0x03, 0x00, 0xff, 0xff, frame, 0x00, 0x0b, 0x08, height >> 8, height & 255, width >> 8, width & 255, 0x01, 0x01, 0x11, 0x00, 0xff, 0xd9]);

test("the public address of a photo accepts only names given by the app", () => {
  assert.deepEqual(photoFile(`${ID}.jpg`), { id: ID, small: false });
  assert.deepEqual(photoFile(`${ID}-s.jpg`), { id: ID, small: true });
  for (const name of ["", `${ID}.png`, `${ID}-S.jpg`, `${ID}-m.jpg`, `../${ID}.jpg`, `${ID}.jpg/`, `${ID.toUpperCase()}.jpg`, "logo.jpg", null, undefined]) assert.equal(photoFile(name), null, String(name));
});

test("a photo lives in the folder of its company, in two sizes", () => {
  assert.equal(photoHref(ID), `/zdjecie/${ID}.jpg`);
  assert.equal(photoHref(ID, true), `/zdjecie/${ID}-s.jpg`);
  assert.equal(photoPath(ORG, ID), `${ORG}/oferta-${ID}.jpg`);
  assert.equal(photoPath(ORG, ID, true), `${ORG}/oferta-${ID}-s.jpg`);
  assert.deepEqual(photoPaths(ORG, [ID]), [`${ORG}/oferta-${ID}.jpg`, `${ORG}/oferta-${ID}-s.jpg`]);
  assert.deepEqual(photoFile(photoHref(ID, true).split("/").at(-1)), { id: ID, small: true });
});

test("the size is read from the file itself, not from what the browser says", () => {
  assert.deepEqual(jpegSize(jpeg(1600, 1067)), { width: 1600, height: 1067 });
  assert.deepEqual(jpegSize(jpeg(480, 640, 0xc2)), { width: 480, height: 640 }, "zapis progresywny");
  assert.equal(jpegSize(jpeg(0, 640)), null);
  assert.equal(jpegSize(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), null, "PNG");
  assert.equal(jpegSize(new TextEncoder().encode("<svg onload=alert(1)>")), null, "tekst");
  assert.equal(jpegSize(jpeg(800, 600).slice(0, 18)), null, "urwany plik");
  assert.equal(jpegSize(new Uint8Array()), null);
});

test("photos keep their proportions and are never enlarged", () => {
  assert.deepEqual(fitInto(4032, 3024, 1600), { width: 1600, height: 1200 });
  assert.deepEqual(fitInto(3024, 4032, 640), { width: 480, height: 640 });
  assert.deepEqual(fitInto(500, 400, 1600), { width: 500, height: 400 });
  assert.deepEqual(fitInto(9000, 3, 1600), { width: 1600, height: 1 }, "panorama ma choć jeden piksel wysokości");
});

test("both sizes of one photo fit into one request", () => {
  assert.equal(MAX_PHOTOS, 12);
  assert.ok(PHOTO_SIZES.large.side > PHOTO_SIZES.small.side);
  assert.ok(PHOTO_SIZES.large.bytes + PHOTO_SIZES.small.bytes < 900_000);
});
