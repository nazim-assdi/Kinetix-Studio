export {};
declare global {
  interface NativePluginParameter {
    id: number;
    title: string;
    unit?: string;
    value: number;
    minimum?: number;
    maximum?: number;
    stepCount?: number;
    automatable?: boolean;
    flags?: number;
  }
  interface NativePluginRequest {
    command: string;
    [key: string]: unknown;
  }
  interface NativePluginBridge {
    nativePluginRequest(payload: NativePluginRequest): Promise<any>;
    platform: string;
  }
  interface Window {
    cadenceDesktop?: NativePluginBridge;
  }
}
