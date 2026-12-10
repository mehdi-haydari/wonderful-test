declare module "proper-lockfile" {
  interface LockOptions {
    retries?: number;
    stale?: number;
    update?: number;
    realpath?: boolean;
  }

  type Release = () => Promise<void>;

  const lockfile: {
    lock(path: string, options?: LockOptions): Promise<Release>;
  };

  export default lockfile;
}
