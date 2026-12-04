const assert = require("node:assert/strict");
const { test } = require("node:test");
const axios = require("axios");
const { findSongVideos } = require("../src/services/youtubeService");

function video(videoId, title, channelTitle) {
  return { id: { videoId }, snippet: { title, channelTitle } };
}

function mockYoutube(t, { search, counts = {}, statisticsError }) {
  const previousKey = process.env.YOUTUBE_API_KEY;
  process.env.YOUTUBE_API_KEY = "test-key";
  t.after(() => {
    if (previousKey === undefined) delete process.env.YOUTUBE_API_KEY;
    else process.env.YOUTUBE_API_KEY = previousKey;
  });

  return t.mock.method(axios, "get", async (url, { params }) => {
    if (url.endsWith("/search")) {
      assert.equal(params.videoEmbeddable, "true");
      assert.equal(params.videoSyndicated, undefined);
      return { data: { items: search(params) } };
    }
    assert.equal(params.part, "statistics");
    if (statisticsError) throw statisticsError;
    const items = params.id.split(",").filter((id) => id in counts)
      .map((id) => ({ id, statistics: { viewCount: String(counts[id]) } }));
    return { data: { items } };
  });
}

test("ranks both credited artists ahead of third-party uploads and sorts by views within groups", async (t) => {
  const get = mockYoutube(t, {
    search(params) {
      assert.equal(params.q, '"Uptown Funk" Mark Ronson');
      return [
        video("cover", "Uptown Funk - Mark Ronson ft Bruno Mars (Cover)", "Cover channel"),
        video("official", "Mark Ronson - Uptown Funk (Official Video) ft. Bruno Mars", "MarkRonsonVEVO"),
        video("live", "Uptown Funk (Live)", "Bruno Mars"),
        video("unrelated", "Bruno Mars - 24K Magic", "Bruno Mars")
      ];
    },
    counts: { official: 80, live: 30, cover: 900 }
  });

  const { items } = await findSongVideos({ title: "Uptown Funk (feat. Bruno Mars)", artist: "Mark Ronson" });
  assert.deepEqual(items.map(({ videoId, artistNameMatch, viewCount }) => [videoId, artistNameMatch, viewCount]), [
    ["official", true, 80],
    ["live", true, 30],
    ["cover", false, 900]
  ]);
  assert.equal(get.mock.callCount(), 2);
});

test("uses a view-ranked search with another credited artist when relevance finds only third parties", async (t) => {
  const cover = video("cover", "Artist One ft Artist Two - Example Song", "Artist One Covers");
  mockYoutube(t, {
    search({ q, order }) {
      if (!order) {
        assert.equal(q, '"Example Song" Artist One');
        return [cover];
      }
      assert.equal(q, '"Example Song" Artist Two');
      assert.equal(order, "viewCount");
      return [video("topic", "Example Song", "Artist Two - Topic"), cover];
    },
    counts: { cover: 900, topic: 1 }
  });

  const { items } = await findSongVideos({ title: "Example Song", artist: "Artist One feat. Artist Two" });
  assert.deepEqual(items.map(({ videoId }) => videoId), ["topic", "cover"]);
});

test("keeps an exact band-name match when statistics are unavailable", async (t) => {
  mockYoutube(t, {
    search: () => [
      video("cover", "Song Name - Artist & the Band", "Covers"),
      video("artist", "Song Name", "Artist & the Band")
    ],
    statisticsError: new Error("statistics unavailable")
  });

  const { items } = await findSongVideos({ title: "Song Name", artist: "Artist & the Band" });
  assert.deepEqual(items.map(({ videoId, viewCount }) => [videoId, viewCount]), [
    ["artist", null], ["cover", null]
  ]);
});
