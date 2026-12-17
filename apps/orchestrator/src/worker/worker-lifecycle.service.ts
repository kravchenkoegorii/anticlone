import { Injectable, type OnApplicationShutdown } from '@nestjs/common';

@Injectable()
export class WorkerLifecycleService implements OnApplicationShutdown {
  private shuttingDown = false;

  isShuttingDown(): boolean {
    return this.shuttingDown;
  }

  onApplicationShutdown(): void {
    this.shuttingDown = true;
  }
}
