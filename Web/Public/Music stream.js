import { streams } from "./Shared/Music%20tracks.js";

export function streamFor(track) {
  return track.file && streams[track.key];
}

// Each URL identifies its exact compressed bytes. Only the browser cache
// keeps played sections between visits. Updated recordings get new URLs.
export async function readPart(context, stream, index, signal) {
  const id = stream.parts[index];
  if (!id) throw Error("Missing music section");
  const url = new URL("./Shared/Audio/" + id + ".mp3", import.meta.url);
  const response = await fetch(url, { signal, cache: "force-cache" });
  if (!response.ok) throw Error("Could not load music");
  const bytes = await response.arrayBuffer();
  signal.throwIfAborted();
  const audio = await context.decodeAudioData(bytes);
  signal.throwIfAborted();
  const start = index * stream.seconds;
  const end = Math.min((index + 1) * stream.seconds, stream.duration);
  const skip = stream.lead + (index ? stream.warmup : 0);
  const origin = start - Math.round(skip * audio.sampleRate) / audio.sampleRate;
  if (audio.duration + 1 / audio.sampleRate < end - origin) throw Error("Incomplete music section");
  return { audio, start, end, origin };
}
