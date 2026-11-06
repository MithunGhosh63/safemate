import type { Config } from "./config.ts";
import type { Db } from "./db/pool.ts";
import { Keys } from "./lib/crypto.ts";
import { JobWorker } from "./services/jobs.ts";
import { Nearby } from "./services/nearby.ts";
import { Push } from "./services/push.ts";
import { Realtime } from "./services/realtime.ts";
import { Sms } from "./services/sms.ts";
import { useNameKeys } from "./lib/names.ts";

/** Everything a service needs, created once at startup. */
export interface Ctx {
  config: Config;
  db: Db;
  keys: Keys;
  push: Push;
  sms: Sms;
  realtime: Realtime;
  jobs: JobWorker;
  nearby: Nearby;
  log: (msg: string) => void;
}

export function createCtx(config: Config, db: Db, log: (msg: string) => void = console.log): Ctx {
  const keys = new Keys(config.appSecret, config.appSecretOld);
  useNameKeys(keys);
  return {
    config,
    db,
    keys,
    push: new Push(db, config, log),
    sms: new Sms(config, db, keys, log),
    realtime: new Realtime(config.databaseUrl),
    jobs: new JobWorker(db, config.jobPollMs, log),
    nearby: new Nearby(config.overpassUrl, log),
    log,
  };
}
