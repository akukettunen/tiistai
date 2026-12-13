import { describe, expect, it } from "vitest";
import {
  contentTypeFor,
  dayLabel,
  downloadName,
  fileLabel,
  filesInPostingOrder,
  formatBytes,
  guessVariant,
  isoWeek,
  mondayOf,
  moveSlide,
  postState,
  postedPlatformsByResource,
  sizeWarning,
  slidesAfterRemoving,
  slidesOf,
  slugify,
  socialFilePath,
  socialFileProblem,
  sortPosts,
  targetState,
} from "./social";

const sha = "85a04cb5" + "0".repeat(56);

describe("files", () => {
  it("puts the content hash in the storage path so a changed file gets a new URL", () => {
    const a = socialFilePath("u1", "r1", "korkein-syotto-4", sha, "image/png", "x1");
    const b = socialFilePath("u1", "r1", "korkein-syotto-4", "f".repeat(64), "image/png", "x1");
    expect(a).toBe("u1/r1/korkein-syotto-4-85a04cb50000-x1.png");
    expect(a).not.toBe(b);
  });

  it("names downloads after what they show", () => {
    expect(downloadName("korkein-syotto-4", { slide: 1, variant: "instagram", content_type: "image/png" }, 4)).toBe(
      "korkein-syotto-4-kuva-2-ig-4x5.png",
    );
    expect(downloadName("julkaisu-1", { slide: 0, variant: "tiktok", content_type: "image/png" }, 1)).toBe(
      "julkaisu-1-tiktok-9x16.png",
    );
    expect(downloadName("ulkopeli-oulu", { slide: 0, variant: "video", content_type: "video/mp4" }, 1)).toBe(
      "ulkopeli-oulu-video.mp4",
    );
  });

  it("labels a file with slide, size and dimensions", () => {
    expect(fileLabel({ slide: 1, variant: "instagram", width: 1080, height: 1350, size_bytes: 194956 }, 4)).toBe(
      "Kuva 2/4 · Instagram 4:5 · 1080×1350 · 190 kt",
    );
    expect(fileLabel({ slide: 0, variant: "video", width: null, height: null, size_bytes: 9515908 }, 1)).toBe(
      "Video 9:16 · 9,1 Mt",
    );
  });

  it("guesses the size from dimensions", () => {
    expect(guessVariant("image/png", 1080, 1350)).toBe("instagram");
    expect(guessVariant("image/png", 1080, 1920)).toBe("tiktok");
    expect(guessVariant("video/mp4", null, null)).toBe("video");
    expect(guessVariant("image/png", 1000, 1000)).toBeNull();
  });

  it("warns when a file is not the exact size", () => {
    expect(sizeWarning("instagram", 1080, 1350)).toBeNull();
    expect(sizeWarning("tiktok", 720, 1280)).toMatch(/720×1280/);
  });

  it("accepts only media files under the limit", () => {
    expect(socialFileProblem({ name: "a.png", type: "image/png", size: 1000 })).toBeNull();
    expect(socialFileProblem({ name: "a.gif", type: "image/gif", size: 1000 })).toMatch(/vain/);
    expect(socialFileProblem({ name: "a.mp4", type: "video/mp4", size: 60 * 1024 * 1024 })).toMatch(/liian suuri/);
  });

  it("knows content types from names", () => {
    expect(contentTypeFor("x.PNG")).toBe("image/png");
    expect(contentTypeFor("x.jpeg")).toBe("image/jpeg");
    expect(contentTypeFor("x.mp4")).toBe("video/mp4");
    expect(contentTypeFor("x.txt")).toBeNull();
  });

  it("makes slugs from Finnish titles", () => {
    expect(slugify("Kauden korkein syöttö")).toBe("kauden-korkein-syotto");
    expect(slugify("Ville Soini.png")).toBe("ville-soini");
    expect(slugify("!!!")).toBe("julkaisu");
  });

  it("formats sizes", () => {
    expect(formatBytes(500)).toBe("1 kt");
    expect(formatBytes(1238709)).toBe("1,2 Mt");
  });
});

describe("carousel order", () => {
  const files = [
    { slide: 1, variant: "tiktok" as const },
    { slide: 0, variant: "tiktok" as const },
    { slide: 1, variant: "instagram" as const },
    { slide: 0, variant: "instagram" as const },
  ];

  it("groups by slide with Instagram first", () => {
    expect(slidesOf(files)).toEqual([
      [files[3], files[1]],
      [files[2], files[0]],
    ]);
  });

  it("lists one size in posting order", () => {
    expect(filesInPostingOrder(files, "instagram").map((f) => f.slide)).toEqual([0, 1]);
  });

  it("swaps neighbours and ignores moves past the ends", () => {
    expect([...moveSlide(4, 1, 1)]).toEqual([
      [1, 2],
      [2, 1],
    ]);
    expect(moveSlide(4, 0, -1).size).toBe(0);
    expect(moveSlide(4, 3, 1).size).toBe(0);
  });

  it("closes the gap after removing a slide", () => {
    expect([...slidesAfterRemoving(4, 1)]).toEqual([
      [2, 1],
      [3, 2],
    ]);
  });
});

describe("planning", () => {
  const today = "2026-12-13";

  it("tells each platform's state", () => {
    expect(targetState({ posted_on: "2026-12-10" }, "2026-12-20", today)).toBe("posted");
    expect(targetState({ posted_on: null }, null, today)).toBe("unscheduled");
    expect(targetState({ posted_on: null }, today, today)).toBe("today");
    expect(targetState({ posted_on: null }, "2026-12-12", today)).toBe("late");
    expect(targetState({ posted_on: null }, "2026-12-14", today)).toBe("planned");
  });

  it("sums a post up", () => {
    const post = { planned_on: "2026-12-12" };
    expect(postState(post, [], today)).toBe("no_targets");
    expect(postState(post, [{ posted_on: "x" }, { posted_on: "y" }], today)).toBe("posted");
    expect(postState(post, [{ posted_on: "x" }, { posted_on: null }], today)).toBe("partial");
    expect(postState(post, [{ posted_on: null }], today)).toBe("late");
  });

  it("sorts dated posts first", () => {
    const posts = [
      { id: "c", planned_on: null, created_at: "1" },
      { id: "b", planned_on: "2026-12-20", created_at: "2" },
      { id: "a", planned_on: "2026-12-14", created_at: "3" },
    ];
    expect(sortPosts(posts).map((p) => p.id)).toEqual(["a", "b", "c"]);
  });

  it("does calendar arithmetic", () => {
    expect(mondayOf("2026-12-13")).toBe("2026-12-07");
    expect(mondayOf("2026-12-14")).toBe("2026-12-14");
    expect(dayLabel("2026-12-14")).toBe("ma 14.12.");
    expect(isoWeek("2026-12-14")).toBe(51);
    expect(isoWeek("2027-01-01")).toBe(53);
  });

  it("lists where each resource is already out", () => {
    const map = postedPlatformsByResource(
      [{ id: "p1", resource_id: "r1" }],
      [
        { post_id: "p1", platform_id: "ig", posted_on: "2026-12-01" },
        { post_id: "p1", platform_id: "tt", posted_on: null },
      ],
      [
        { id: "ig", name: "Instagram-syöte" },
        { id: "tt", name: "TikTok" },
      ],
    );
    expect(map.get("r1")).toEqual(["Instagram-syöte"]);
  });
});
