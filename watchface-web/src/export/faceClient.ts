import type {
  EstimateRequest,
  EstimateResult,
  ExportRequest,
  ExportResult,
  FitRequest,
  FitResult,
  LoadRequest,
  ProgressMessage,
  SmartRequest,
  SmartResult,
  WorkerRequest,
  WorkerResponse,
} from './protocol.ts';

export type ExportProgressHandler = (progress: {
  phase: 'encode' | 'pack';
  done: number;
  total: number;
  label?: string;
}) => void;

type RequestPayload<T extends WorkerRequest> = Omit<T, 'type' | 'requestId'>;

interface PendingEntry {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  onProgress?: ExportProgressHandler;
}

export class FaceExportClient {
  private readonly worker: Worker;
  private nextId = 1;
  private readonly pending = new Map<number, PendingEntry>();

  constructor() {
    this.worker = new Worker(new URL('./face.worker.ts', import.meta.url), {
      type: 'module',
    });
    this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      this.handleMessage(event.data);
    };
    this.worker.onerror = (event: ErrorEvent) => {
      const error = new Error(event.message || '打包引擎 Worker 运行异常');
      for (const entry of this.pending.values()) {
        entry.reject(error);
      }
      this.pending.clear();
    };
  }

  private handleMessage(message: WorkerResponse): void {
    if (message.type === 'progress') {
      const entry = this.pending.get(message.requestId);
      entry?.onProgress?.({
        phase: message.phase,
        done: message.done,
        total: message.total,
        label: message.label,
      });
      return;
    }
    const entry = this.pending.get(message.requestId);
    if (!entry) return;
    this.pending.delete(message.requestId);
    if (message.type === 'error') {
      entry.reject(new Error(message.message));
      return;
    }
    if (message.type === 'loaded') {
      entry.resolve(undefined);
      return;
    }
    entry.resolve((message as { result?: unknown }).result);
  }

  private request<TResult, TRequest extends WorkerRequest>(
    message: Omit<TRequest, 'requestId'>,
    transfer: Transferable[] = [],
    onProgress?: ExportProgressHandler,
  ): Promise<TResult> {
    const requestId = this.nextId;
    this.nextId += 1;
    return new Promise<TResult>((resolve, reject) => {
      this.pending.set(requestId, {
        resolve: resolve as (value: unknown) => void,
        reject,
        onProgress,
      });
      const payload = { ...message, requestId } as TRequest;
      if (transfer.length) {
        this.worker.postMessage(payload, transfer);
      } else {
        this.worker.postMessage(payload);
      }
    });
  }

  load(payload: RequestPayload<LoadRequest>): Promise<void> {
    const transfer: Transferable[] = [];
    for (const wallpaper of payload.wallpapers) {
      for (const frame of wallpaper.frames) {
        transfer.push(frame);
      }
    }
    return this.request<void, LoadRequest>({ type: 'load', ...payload }, transfer);
  }

  smart(payload: RequestPayload<SmartRequest>): Promise<SmartResult> {
    return this.request<SmartResult, SmartRequest>({ type: 'smart', ...payload });
  }

  estimate(payload: RequestPayload<EstimateRequest>): Promise<EstimateResult> {
    return this.request<EstimateResult, EstimateRequest>({ type: 'estimate', ...payload });
  }

  fit(payload: RequestPayload<FitRequest>): Promise<FitResult> {
    return this.request<FitResult, FitRequest>({ type: 'fit', ...payload });
  }

  exportFace(
    payload: RequestPayload<ExportRequest>,
    onProgress?: ExportProgressHandler,
  ): Promise<ExportResult> {
    return this.request<ExportResult, ExportRequest>(
      { type: 'export', ...payload },
      [],
      onProgress,
    );
  }

  terminate(): void {
    for (const entry of this.pending.values()) {
      entry.reject(new Error('打包引擎已关闭'));
    }
    this.pending.clear();
    this.worker.terminate();
  }
}

export type { ProgressMessage };
