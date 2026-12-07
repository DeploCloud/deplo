const OR = new Intl.ListFormat("en", { type: "disjunction" });

// "An instance admin adds one" + ": Alex or Sam", or nothing when no admin is known.
export const adminNamesSuffix = (names: string[]) =>
  names.length > 0 ? `: ${OR.format(names.slice(0, 3))}` : "";
