/// <reference types="vite/client" />

declare const __APP_VERSION__: string;

interface ImportMetaEnv {
  readonly VITE_DISPATCH_TOKEN?: string;
  readonly VITE_CRM_PROXY?: string;
}

interface ZohoConnectionRequest {
  url: string;
  method: "GET" | "POST";
  parameters?: Record<string, string>;
  headers?: Record<string, string>;
  param_type?: number;
}

interface ZohoEmbededApp {
  on(event: string, callback: (data?: unknown) => void): void;
  init(): void | Promise<void>;
}

interface ZohoCurrentUserResponse {
  users?: Array<{
    id: string;
    full_name: string;
    email: string;
    role?: { name: string };
    profile?: { name: string };
  }>;
}

interface Window {
  __zohoParentReady?: boolean;
  __zohoParentMessages?: number;
  __zohoParentLast?: string;
  __zohoParentWatch?: boolean;
  __zohoInit?: void | Promise<void>;
  ZOHO?: {
    embeddedApp: ZohoEmbededApp;
    CRM: {
      CONFIG: {
        getCurrentUser(): Promise<ZohoCurrentUserResponse>;
      };
      API?: {
        coql(query: { select_query: string }): Promise<unknown>;
        getRelatedRecords?(input: {
          Entity: string;
          RecordID: string;
          RelatedList: string;
          page: number;
          per_page: number;
          fields?: string;
        }): Promise<unknown>;
      };
      HTTP?: {
        get(request: { url: string; params?: Record<string, string> }): Promise<unknown>;
      };
      CONNECTION: {
        invoke(connectionName: string, request: ZohoConnectionRequest): Promise<unknown>;
      };
    };
  };
}
