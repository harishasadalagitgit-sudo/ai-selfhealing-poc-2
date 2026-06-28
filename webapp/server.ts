import express, { Request, Response, NextFunction } from 'express';
import path from 'path';
import crypto from 'crypto';

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ── In-memory data store ──────────────────────────────────────────────────────

const USERS: Record<string, string> = {
  admin: 'password123',
  testuser: 'test123',
};

const ROOMS = [
  { id: 1, name: 'Room 101', type: 'Single', price: 80,  capacity: 1, available: true,  amenities: ['WiFi', 'TV'] },
  { id: 2, name: 'Room 102', type: 'Single', price: 85,  capacity: 1, available: true,  amenities: ['WiFi', 'TV', 'AC'] },
  { id: 3, name: 'Room 201', type: 'Double', price: 130, capacity: 2, available: true,  amenities: ['WiFi', 'TV', 'AC', 'Mini-bar'] },
  { id: 4, name: 'Room 202', type: 'Double', price: 140, capacity: 2, available: false, amenities: ['WiFi', 'TV', 'AC', 'Mini-bar', 'Balcony'] },
  { id: 5, name: 'Suite 301', type: 'Suite', price: 250, capacity: 4, available: true,  amenities: ['WiFi', 'TV', 'AC', 'Mini-bar', 'Balcony', 'Jacuzzi'] },
  { id: 6, name: 'Suite 302', type: 'Suite', price: 300, capacity: 4, available: true,  amenities: ['WiFi', 'TV', 'AC', 'Mini-bar', 'Balcony', 'Jacuzzi', 'Butler'] },
];

interface Booking {
  id: string;
  roomId: number;
  roomName: string;
  guestName: string;
  checkIn: string;
  checkOut: string;
  username: string;
  status: 'confirmed' | 'cancelled';
  createdAt: string;
}

const BOOKINGS: Booking[] = [];
const TOKENS = new Map<string, string>(); // token → username

// ── Auth middleware ───────────────────────────────────────────────────────────

function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const auth = req.headers.authorization;
  if (!auth?.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorised' });
    return;
  }
  const token = auth.slice(7);
  const username = TOKENS.get(token);
  if (!username) {
    res.status(401).json({ error: 'Invalid or expired token' });
    return;
  }
  (req as any).username = username;
  next();
}

// ── Auth routes ───────────────────────────────────────────────────────────────

app.post('/api/auth/login', (req: Request, res: Response) => {
  const { username, password } = req.body as { username: string; password: string };
  if (!username || !password) {
    res.status(400).json({ error: 'Username and password required' });
    return;
  }
  if (USERS[username] !== password) {
    res.status(401).json({ error: 'Invalid credentials' });
    return;
  }
  const token = crypto.randomBytes(32).toString('hex');
  TOKENS.set(token, username);
  res.json({ token, username });
});

app.post('/api/auth/logout', requireAuth, (req: Request, res: Response) => {
  const token = req.headers.authorization!.slice(7);
  TOKENS.delete(token);
  res.json({ message: 'Logged out' });
});

app.get('/api/auth/me', requireAuth, (req: Request, res: Response) => {
  res.json({ username: (req as any).username });
});

// ── Room routes ───────────────────────────────────────────────────────────────

app.get('/api/rooms', requireAuth, (req: Request, res: Response) => {
  const { type } = req.query;
  const rooms = type ? ROOMS.filter(r => r.type === type) : ROOMS;
  res.json(rooms);
});

app.get('/api/rooms/:id', requireAuth, (req: Request, res: Response) => {
  const room = ROOMS.find(r => r.id === Number(req.params.id));
  if (!room) {
    res.status(404).json({ error: 'Room not found' });
    return;
  }
  res.json(room);
});

// ── Booking routes ────────────────────────────────────────────────────────────

app.get('/api/bookings', requireAuth, (req: Request, res: Response) => {
  const username = (req as any).username as string;
  const userBookings = BOOKINGS.filter(b => b.username === username);
  res.json(userBookings);
});

app.post('/api/bookings', requireAuth, (req: Request, res: Response) => {
  const { roomId, guestName, checkIn, checkOut } = req.body as {
    roomId: number; guestName: string; checkIn: string; checkOut: string;
  };

  if (!roomId || !guestName || !checkIn || !checkOut) {
    res.status(400).json({ error: 'All fields required: roomId, guestName, checkIn, checkOut' });
    return;
  }

  const room = ROOMS.find(r => r.id === Number(roomId));
  if (!room) {
    res.status(404).json({ error: 'Room not found' });
    return;
  }
  if (!room.available) {
    res.status(409).json({ error: 'Room is not available' });
    return;
  }

  const checkInDate = new Date(checkIn);
  const checkOutDate = new Date(checkOut);
  if (checkOutDate <= checkInDate) {
    res.status(400).json({ error: 'Check-out must be after check-in' });
    return;
  }

  const booking: Booking = {
    id: crypto.randomBytes(8).toString('hex'),
    roomId: room.id,
    roomName: room.name,
    guestName,
    checkIn,
    checkOut,
    username: (req as any).username,
    status: 'confirmed',
    createdAt: new Date().toISOString(),
  };

  BOOKINGS.push(booking);
  res.status(201).json(booking);
});

app.delete('/api/bookings/:id', requireAuth, (req: Request, res: Response) => {
  const username = (req as any).username as string;
  const index = BOOKINGS.findIndex(b => b.id === req.params.id && b.username === username);
  if (index === -1) {
    res.status(404).json({ error: 'Booking not found' });
    return;
  }
  BOOKINGS[index].status = 'cancelled';
  res.json({ message: 'Booking cancelled', booking: BOOKINGS[index] });
});

// ── Stats (dashboard) ─────────────────────────────────────────────────────────

app.get('/api/stats', requireAuth, (req: Request, res: Response) => {
  const username = (req as any).username as string;
  res.json({
    totalRooms: ROOMS.length,
    availableRooms: ROOMS.filter(r => r.available).length,
    myBookings: BOOKINGS.filter(b => b.username === username && b.status === 'confirmed').length,
  });
});

// ── Page routes ───────────────────────────────────────────────────────────────
// express.static already serves /login.html, /dashboard.html etc. directly.
// These catch-alls handle clean URL variants (e.g. /dashboard → dashboard.html).

app.get('/', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'login.html')));
app.get('/dashboard', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'dashboard.html')));
app.get('/rooms', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'rooms.html')));
app.get('/booking', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'booking.html')));

app.listen(PORT, () => {
  console.log(`Hotel Booking App running at http://localhost:${PORT}`);
});

export default app;
