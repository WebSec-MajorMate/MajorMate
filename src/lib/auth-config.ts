export function isAuthConfigured() {
  return Boolean(process.env.MONGODB_URI && process.env.AUTH_SECRET);
}

export function safeCallbackUrl(value: string | null | undefined) {
  if (value?.startsWith("/") && !value.startsWith("//") && !/[\\\u0000-\u001f\u007f]/.test(value)) {
    return value;
  }

  return "/my";
}
