// Small display helpers shared by more than one page

export function formatPrice(price) {
  if (!price) return "";
  // Free games come back as 0, which is worth saying out loud rather than "$0.00"
  if (!price.current) return "Free";

  const amount = `$${price.current.toFixed(2)}`;
  if (!price.discountPercent) return amount;
  return `${amount} (-${price.discountPercent}%)`;
}

// "A", "A and B", "A, B and C"
export function listNames(names) {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
