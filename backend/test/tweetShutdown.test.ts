import assert from "node:assert/strict";
import { test } from "node:test";
import { twitterApi } from "../src/common/config/twitterApi";
import { TweetMonitoringService } from "../src/modules/tweet/tweetServices";

function monitor() {
  // Use a separate instance state without starting the server or connecting to MongoDB.
  const stored: string[] = [];
  const advanced: string[] = [];
  const service: TweetMonitoringService = Object.assign(Object.create(TweetMonitoringService.prototype), {
    readUsersFromFile: () => ["one", "two", "three", "four", "five", "six"],
    getLastCheckedTime: async () => new Date(0),
    updateLastCheckedTime: async (user: string) => advanced.push(user),
    batchAnalyzeTweets: async (rows: unknown[]) => rows,
    batchInsertTweets: async (rows: { twitterId: string }[]) => stored.push(...rows.map(row => row.twitterId)),
    delay: async () => {},
  });
  return { service, stored, advanced };
}

function failed(status: number, code: string) {
  return { isAxiosError: true, response: { status, data: { code } } };
}

test("a discontinued search stops before the next batch and reports a failed poll", async t => {
  const { service, advanced } = monitor();
  const get = t.mock.method(twitterApi, "get", async () => {
    throw failed(410, "service_discontinued");
  });
  await assert.rejects(service.getTweetsForUsers(), /service_discontinued/);
  assert.equal(get.mock.callCount(), 3);
  assert.deepEqual(advanced, []);
});

test("successful siblings finish and are stored before reporting the outage", async t => {
  const { service, stored, advanced } = monitor();
  let attempts = 0;
  t.mock.method(twitterApi, "get", async () => {
    if (++attempts !== 2) throw failed(410, "service_discontinued");
    await new Promise<void>(resolve => setImmediate(resolve));
    return { data: { tweets: [{ id: "123", text: "news" }] } };
  });
  await assert.rejects(service.getTweetsForUsers(), /service_discontinued/);
  assert.deepEqual(advanced, ["two"]);
  assert.deepEqual(stored, ["123"]);
});

test("unrelated failures still allow later users to be checked", async t => {
  const { service, advanced } = monitor();
  let attempts = 0;
  t.mock.method(twitterApi, "get", async () => {
    if (++attempts === 1) throw failed(410, "other");
    if (attempts === 2) throw failed(429, "service_discontinued");
    return { data: { tweets: [] } };
  });
  await service.getTweetsForUsers();
  assert.equal(attempts, 6);
  assert.deepEqual(advanced.sort(), ["five", "four", "six", "three"]);
});
