import { expect, it, vi } from "vite-plus/test";

const native = vi.hoisted(() => ({
  createDataChannel: vi.fn(),
  addTrack: vi.fn(),
  closePeer: vi.fn(),
  getUserMedia: vi.fn(),
  startAudio: vi.fn(),
  stopAudio: vi.fn(),
}));

vi.mock("react-native", () => ({
  AppState: { currentState: "active" },
  Platform: { OS: "ios" },
}));
vi.mock("react-native-webrtc", () => ({
  mediaDevices: { getUserMedia: native.getUserMedia },
  RTCPeerConnection: class {
    createDataChannel = native.createDataChannel;
    addTrack = native.addTrack;
    close = native.closePeer;
  },
}));
vi.mock("./voiceAudio", () => ({
  voiceAudio: { start: native.startAudio, stop: native.stopAudio },
}));

import { createNativeVoiceMedia } from "./codexVoiceMedia";

it.each(["createDataChannel", "addTrack"] as const)(
  "releases native call resources when %s fails during setup",
  async (operation) => {
    const channel = { close: vi.fn() };
    const track = { stop: vi.fn() };
    const microphone = {
      getAudioTracks: () => [track],
      getTracks: () => [track],
      release: vi.fn(),
    };
    native.createDataChannel.mockReset().mockReturnValue(channel);
    native.addTrack.mockReset();
    native.closePeer.mockReset();
    native.getUserMedia.mockReset().mockResolvedValue(microphone);
    native.startAudio.mockReset().mockResolvedValue(false);
    native.stopAudio.mockReset().mockResolvedValue(undefined);
    native[operation].mockImplementationOnce(() => {
      throw new Error("Native setup failed");
    });

    const open = createNativeVoiceMedia(() => {});
    await expect(
      open(
        { connected() {}, disconnected() {}, failed() {}, playbackBlocked() {} },
        { voice: "", microphoneId: "", outputMuted: false, shareContext: false },
      ),
    ).rejects.toThrow("Native setup failed");
    expect(native.closePeer).toHaveBeenCalledTimes(1);
    expect(channel.close).toHaveBeenCalledTimes(operation === "addTrack" ? 1 : 0);
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(microphone.release).toHaveBeenCalledTimes(1);
    expect(native.stopAudio).toHaveBeenCalledTimes(1);
  },
);
