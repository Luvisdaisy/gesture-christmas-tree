import type { GestureBus } from "@/hooks/useHandGestures";
import type { VideoSize } from "./videoFrame";

export const DURATION = 10;

export type VideoPerformance = {
  bus: GestureBus;
  size: VideoSize;
  spin?: number;
};

export const TRACKS = [
  {
    name: "AM",
    artist: "T-Chenxi, Puer, BallyCash",
    url: "/audio/am.mp3",
    // 112 BPM，前奏渐强后进入鼓点，每四拍切换动作。
    beats: [0, 1.39, 3.54, 5.68, 7.82],
    spin: [0.38, 0.2, 1.5, 0.2, 1.05],
  },
  {
    name: "No stay",
    artist: "T-Chenxi",
    url: "/audio/no-stay.mp3",
    // 89 BPM，原曲 30–40 秒。从主鼓点进入开始，每两拍切换动作。
    beats: [0, 2.35, 3.69, 5.04, 6.39, 7.73, 9.08],
    spin: [0.7, 0.24, 1.4, 0.24, 1.7, 0.24, 0.65],
  },
];

export type Track = (typeof TRACKS)[number];

export function cueAt(track: Track, seconds: number) {
  let i = 0;
  while (i + 1 < track.beats.length && track.beats[i + 1] <= seconds) i++;
  return { pose: i % 2 ? "FIST" : "OPEN", spin: track.spin[i] } as const;
}
