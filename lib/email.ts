/** A reply address we could write to: it needs a dot after the @ ("karim@gmail" is not one). Browser-safe. */
export const isEmail = (s: string) => /^[^\s@<>]{1,64}@[^\s@<>]{1,190}\.[a-z]{2,}$/i.test(s);
