import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";

const rates = [44100, 48000, 32000];
const bitrates = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const framesPerPart = 250;
const warmup = 4;

// Each part is a complete, independently decodable MPEG-1 Layer III file.
// Copy the original frames without transcoding. The first frame supplies the
// bit reservoir, then four real frames prime the synthesis filter for seeks.
export function segmentMusic(bytes, file, ms, directory, assets) {
  const invalid = () => { throw Error("Invalid MPEG-1 Layer III frames in " + file); };
  const tag = bytes.toString("ascii", 0, 3) === "ID3" ?
    10 + bytes.subarray(6, 10).reduce((n, b) => 128 * n + b, 0) : 0;
  const rate = rates[bytes[tag + 2] >> 2 & 3];
  const mono = at => bytes[at + 3] >> 6 === 3;
  const header = mono(tag) ? 21 : 36;
  const info = tag + header;
  if (!rate || !["Xing", "Info"].includes(bytes.toString("ascii", info, info + 4)) ||
      !(bytes.readUInt32BE(info + 4) & 1)) invalid();
  const frames = bytes.readUInt32BE(info + 8);
  const duration = frames * 1152 / rate;
  if (Math.round(duration * 1000) !== ms) throw Error("Windows duration differs for " + file);

  const offsets = [];
  let at = tag;
  for (let i = 0; i <= frames; i++) {
    const bitrate = bitrates[bytes[at + 2] >> 4];
    if (bytes[at] !== 255 || bytes[at + 1] !== 251 || !bitrate ||
        rates[bytes[at + 2] >> 2 & 3] !== rate || mono(at) !== mono(tag)) invalid();
    if (i) offsets.push(at); // Skip the file-wide Xing header.
    at += Math.floor(144000 * bitrate / rate) + (bytes[at + 2] >> 1 & 1);
  }
  if (at > bytes.length) invalid();
  offsets.push(at);

  // Gapless delay and padding in the encoder extension, including the
  // decoder's 529-sample synthesis delay when reading raw MPEG frames.
  const tagged = bytes.readUInt32BE(info + 4) === 15 &&
    /^(LAME|Lavc|Lavf)/.test(bytes.toString("ascii", info + 120, info + 124));
  const trim = tagged ? bytes.readUIntBE(info + 141, 3) : 0;
  const lead = trim ? (trim >> 12) + 529 : 0;
  const playable = frames * 1152 - (trim >> 12) - (trim & 4095);
  if (playable <= 0 || playable + lead > frames * 1152) invalid();
  const parts = [];
  for (let start = 0; start * 1152 < playable; start += framesPerPart) {
    // Include the end of the last audible frame and a little post-roll
    // for the resampler and the electron's centered spectrum window.
    const end = Math.min(frames, start + framesPerPart + Math.ceil(lead / 1152) + 1);
    const first = start ? start - warmup : 0;
    let data = bytes.subarray(offsets[first], offsets[end]);
    if (start) {
      const primer = Buffer.alloc(Math.floor(144000 * 320 / rate));
      bytes.copy(primer, 0, offsets[first], offsets[first] + 4);
      primer[2] = 0xe0 | (primer[2] & 0x0c);
      // MPEG-1 can refer to up to 511 preceding main-data bytes.
      let needed = 511;
      for (let i = first - 1; needed; i--) {
        const n = Math.min(needed, offsets[i + 1] - offsets[i] - header);
        bytes.copy(primer, primer.length - 511 + needed - n, offsets[i + 1] - n, offsets[i + 1]);
        needed -= n;
      }
      data = Buffer.concat([primer, data]);
    }
    const id = createHash("sha256").update(data).digest("hex").slice(0, 32);
    const name = id + ".mp3";
    writeFileSync(new URL(name, directory), data);
    assets.add(name);
    parts.push(id);
  }
  return { duration, stream: { parts, seconds: framesPerPart * 1152 / rate,
    lead: lead / rate, warmup: (warmup + 1) * 1152 / rate, duration: playable / rate } };
}
