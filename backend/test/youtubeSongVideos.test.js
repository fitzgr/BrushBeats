const assert = require("node:assert/strict");
const { test } = require("node:test");
const axios = require("axios");
const { findSongVideos } = require("../src/services/youtubeService");

const duaLipaChannel = "UC-J-KZfRV8c13fOCkhXdLiQ";

function video(videoId, title, channelTitle, channelId = channelTitle) {
  return { id: { videoId }, snippet: { title, channelTitle, channelId } };
}

function mockYoutube(t, { general, targeted = [], counts = {}, statisticsError }) {
  const previousKey = process.env.YOUTUBE_API_KEY;
  process.env.YOUTUBE_API_KEY = "test-key";
  t.after(() => {
    if (previousKey === undefined) delete process.env.YOUTUBE_API_KEY;
    else process.env.YOUTUBE_API_KEY = previousKey;
  });

  return t.mock.method(axios, "get", async (url, { params }) => {
    if (url.endsWith("/search")) {
      return { data: { items: params.channelId ? targeted : general } };
    }
    assert.equal(params.part, "statistics");
    if (statisticsError) throw statisticsError;
    const items = params.id.split(",").filter((id) => id in counts)
      .map((id) => ({ id, statistics: { viewCount: String(counts[id]) } }));
    return { data: { items } };
  });
}

test("searches Dua Lipa's channel directly and sorts each result group by views", async (t) => {
  const official = video("official", "Dua Lipa - Levitating", "Dua Lipa", duaLipaChannel);
  const get = mockYoutube(t, {
    general: [
      video("cover", "Dua Lipa - Levitating (Cover)", "Cover channel"),
      official,
      video("remix", "Dua Lipa - Levitating (Remix)", "Remix channel"),
      video("unrelated", "Dua Lipa - Houdini", "Dua Lipa", duaLipaChannel)
    ],
    targeted: [official, video("lyric", "Levitating (Lyric Video)", "Dua Lipa", duaLipaChannel)],
    counts: { official: 8, lyric: 120, cover: 400, remix: 900 }
  });

  const { items } = await findSongVideos({ title: "Levitating", artist: "Dua Lipa" });
  assert.deepEqual(items.map(({ videoId, artistChannel, viewCount }) => [videoId, artistChannel, viewCount]), [
    ["lyric", true, 120],
    ["official", true, 8],
    ["remix", false, 900],
    ["cover", false, 400]
  ]);
  assert.equal(get.mock.calls[1].arguments[1].params.channelId, duaLipaChannel);
  assert.equal(get.mock.calls[1].arguments[1].params.q, '"Levitating"');
  assert.equal(get.mock.callCount(), 3);
});

test("exact artist-name and Topic channels rank above covers without a verified badge", async (t) => {
  mockYoutube(t, {
    general: [
      video("cover", "Example Artist - Example Song", "Example Artist Covers"),
      video("artist", "Example Song", "Example Artist"),
      video("topic", "Example Song", "Example Artist - Topic"),
      video("unknown", "Example Artist - Example Song", "Another Channel")
    ],
    counts: { cover: 900, artist: 250, topic: 1 }
  });

  const { items } = await findSongVideos({ title: "Example Song", artist: "Example Artist" });
  assert.deepEqual(items.map(({ videoId }) => videoId), ["artist", "topic", "cover", "unknown"]);
  assert.equal(items.some(({ artistChannel }) => artistChannel), false);
  assert.equal(items.at(-1).viewCount, null);
});

test("keeps official results available when video statistics fail", async (t) => {
  mockYoutube(t, {
    general: [video("cover", "Dua Lipa - Levitating", "Cover channel")],
    targeted: [video("official", "Levitating", "Dua Lipa", duaLipaChannel)],
    statisticsError: new Error("statistics unavailable")
  });

  const { items } = await findSongVideos({ title: "Levitating", artist: "Dua Lipa" });
  assert.deepEqual(items.map(({ videoId, viewCount }) => [videoId, viewCount]), [
    ["official", null], ["cover", null]
  ]);
});
