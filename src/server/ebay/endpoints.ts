import type { Environment } from "../../shared/types.ts";
import { env } from "../env.ts";

export function apiHost(environment: Environment): string {
  return environment === "production"
    ? "https://api.ebay.com"
    : "https://api.sandbox.ebay.com";
}

export function authHost(environment: Environment): string {
  return environment === "production"
    ? "https://auth.ebay.com"
    : "https://auth.sandbox.ebay.com";
}

export function tradingUrl(environment: Environment): string {
  return `${apiHost(environment)}/ws/api.dll`;
}

export function tokenUrl(environment: Environment): string {
  return `${apiHost(environment)}/identity/v1/oauth2/token`;
}

export function accountApiBase(environment: Environment): string {
  return `${apiHost(environment)}/sell/account/v1`;
}

export function mediaApiBase(environment: Environment): string {
  if (env.mediaApiBase) return env.mediaApiBase;
  return `${apiHost(environment)}/commerce/media/v1`;
}
