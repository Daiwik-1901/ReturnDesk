import type { Client } from "pg";
import { REASONS, type Resolution, type Status } from "../src/lib/domain";

const CUSTOMERS = [
  ["Aarav Sharma", "aarav.sharma@example.com", "+91 98200 11001"],
  ["Diya Patel", "diya.patel@example.com", "+91 98200 11002"],
  ["Kabir Singh", "kabir.singh@example.com", null],
  ["Meera Iyer", "meera.iyer@example.com", "+91 98200 11004"],
  ["Rohan Deshmukh", "rohan.deshmukh@example.com", "+91 98200 11005"],
  ["Sara Khan", "sara.khan@example.com", null],
  ["Vikram Rao", "vikram.rao@example.com", "+91 98200 11007"],
  ["Nisha Bose", "nisha.bose@example.com", "+91 98200 11008"],
  ["Joel D'Souza", "joel.dsouza@example.com", "+91 98200 11009"],
] as const;

const ITEMS = [
  ["SHOE-RUN-09", "Running Shoes, size 9", 3499],
  ["PILLOW-NECK", "Memory Foam Neck Pillow", 1299],
  ["BAG-TOTE-GRN", "Canvas Tote Bag, green", 799],
  ["LAMP-DESK-01", "Adjustable Desk Lamp", 1849.5],
  ["TEE-BLK-M", "Cotton T-Shirt, black M", 599],
  ["MUG-SET-4", "Ceramic Mug Set of 4", 999],
  ["CUSHION-SEAT", "Orthopaedic Seat Cushion", 1999],
] as const;

// Each status is paired with every reason, so 8 rounds x 5 reasons = 40 requests.
const ROUNDS: { status: Status; resolution?: Resolution }[] = [
  { status: "open" },
  { status: "in_review" },
  { status: "approved", resolution: "refund" },
  { status: "rejected" },
  { status: "completed", resolution: "refund" },
  { status: "open" },
  { status: "approved", resolution: "replacement" },
  { status: "completed", resolution: "store_credit" },
];

const NOTES: Record<Status, string[]> = {
  open: ["Customer called to ask about the timeline."],
  in_review: ["Photos requested from the customer.", "Photos received, checking with the warehouse."],
  approved: ["Photos confirm the complaint.", "Approved, waiting for the item to be picked up."],
  rejected: ["Outside the return window.", "Explained the decision to the customer by email."],
  completed: ["Item received at the warehouse.", "Customer confirmed everything is settled."],
};

const HOUR = 60 * 60 * 1000;

export async function insertSeedData(client: Client) {
  const total = ROUNDS.length * REASONS.length;

  for (let i = 0; i < total; i++) {
    const { status, resolution } = ROUNDS[Math.floor(i / REASONS.length)];
    const reason = REASONS[i % REASONS.length];
    // Stepping by 7 through 40 slots visits each once, which mixes the dates
    // so that the newest-first list is not grouped by status.
    const createdAt = new Date(Date.now() - (((i * 7) % total) + 1) * 18 * HOUR);
    const updatedAt = new Date(createdAt.getTime() + (status === "open" ? 0 : 12 * HOUR));
    const [name, email, phone] = CUSTOMERS[i % CUSTOMERS.length];
    const [sku, itemName, price] = ITEMS[i % ITEMS.length];
    const quantity = (i % 3) + 1;

    const { rows } = await client.query(
      `INSERT INTO return_requests
         (customer_name, customer_email, customer_phone, order_number, item_sku, item_name,
          quantity, reason, status, resolution, refund_amount, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       RETURNING id`,
      [
        name, email, phone, `ORD-${5001 + i}`, sku, itemName,
        quantity, reason, status, resolution ?? null,
        resolution === "refund" ? price * quantity : null,
        createdAt, updatedAt,
      ],
    );

    if (i % 3 === 0) continue; // leave some requests without notes
    for (const [n, body] of NOTES[status].entries()) {
      await client.query("INSERT INTO notes (request_id, body, created_at) VALUES ($1, $2, $3)", [
        rows[0].id,
        body,
        new Date(createdAt.getTime() + (n + 1) * HOUR),
      ]);
    }
  }
  return total;
}
