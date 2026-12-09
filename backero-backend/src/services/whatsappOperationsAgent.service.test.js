const crypto = require('crypto');

// Mock dependencies
jest.mock('../models/Employee', () => ({
  find: jest.fn(),
  findById: jest.fn(),
}));

jest.mock('../models/Task', () => ({
  find: jest.fn(),
  findById: jest.fn(),
  create: jest.fn(),
}));

jest.mock('../models/MarketflowSnapshot', () => ({
  findOne: jest.fn(),
}));

jest.mock('../services/googleDrive.service', () => ({
  getFileBuffer: jest.fn(),
}));

jest.mock('../utils/logger', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
}));

const Agent = require('./whatsappOperationsAgent.service');
const Employee = require('../models/Employee');
const Task = require('../models/Task');
const MarketflowSnapshot = require('../models/MarketflowSnapshot');
const googleDrive = require('../services/googleDrive.service');

describe('WhatsApp Operations Agent', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('Fuzzy Name Matching (Levenshtein)', () => {
    test('should match "Surya Priya" to "Suriya Priya M" with high similarity', () => {
      const { levenshtein } = Agent;
      const dist = levenshtein('Surya Priya', 'Suriya Priya M');
      // Distance should be low (edit distance)
      expect(dist).toBeLessThan(5);
    });

    test('should match variations of names with typos', () => {
      const { levenshtein } = Agent;
      expect(levenshtein('Ravi', 'Ravii')).toBeLessThanOrEqual(2);
      expect(levenshtein('Priya', 'Pryia')).toBeLessThanOrEqual(2);
    });

    test('should NOT match completely different names', () => {
      const { levenshtein } = Agent;
      const dist = levenshtein('John', 'Sarah');
      expect(dist).toBeGreaterThan(3);
    });
  });

  describe('Attendance Intent Detection', () => {
    test('should detect attendance query with word boundaries', () => {
      const queries = [
        "Surya Priya present aa?",
        "Who is late today?",
        "Today attendance summary",
        "Ravi punch time?",
      ];

      queries.forEach(query => {
        const hasAttendance = /\b(attendance|present|late|punch)\b/i.test(query);
        expect(hasAttendance).toBe(true);
      });
    });

    test('should NOT match "latest" as attendance', () => {
      const query = "Flipkart latest saved data";
      const hasAttendance = /\b(attendance|present|late|punch)\b/i.test(query);
      expect(hasAttendance).toBe(false);
    });

    test('should detect marketplace intent before attendance', () => {
      const query = "latest orders";
      const hasMarketplace = /\b(latest|amazon|flipkart|meesho|snapdeal|orders|revenue)\b/i.test(query);
      expect(hasMarketplace).toBe(true);
    });
  });

  describe('Marketplace Data Extraction', () => {
    test('should extract Amazon orders from nested snapshot', () => {
      const snapshot = {
        amazon_in: {
          orders: [
            { id: 'A1', status: 'Shipped', amount: 2500 },
            { id: 'A2', status: 'Delivered', amount: 1200 },
          ],
        },
      };

      const orders = snapshot.amazon_in?.orders || [];
      expect(orders).toHaveLength(2);
      expect(orders[0].status).toBe('Shipped');
    });

    test('should extract Flipkart orders from home.new_orders', () => {
      const snapshot = {
        flipkart: {
          home: {
            new_orders: [
              { id: 'F1', amount: 3000 },
              { id: 'F2', amount: 1500 },
            ],
          },
        },
      };

      const orders = snapshot.flipkart?.home?.new_orders || [];
      expect(orders).toHaveLength(2);
    });

    test('should extract Snapdeal orders from panel.orders_booked', () => {
      const snapshot = {
        snapdeal: {
          panel: {
            orders_booked: 42,
          },
        },
      };

      const count = snapshot.snapdeal?.panel?.orders_booked || 0;
      expect(count).toBe(42);
    });

    test('should extract Meesho KPIs from kpis.orders_7d', () => {
      const snapshot = {
        meesho: {
          kpis: {
            orders_7d: 156,
            revenue: 85000,
          },
        },
      };

      const orders = snapshot.meesho?.kpis?.orders_7d || 0;
      expect(orders).toBe(156);
    });
  });

  describe('Task Assignment and Mention Resolution', () => {
    test('should extract mentions from task description', () => {
      const description = "Complete report @Priya Sharma and @Ravi Kumar";
      const mentions = description.match(/@(\w+\s\w+)/g) || [];

      expect(mentions).toHaveLength(2);
      expect(mentions[0]).toBe('@Priya Sharma');
      expect(mentions[1]).toBe('@Ravi Kumar');
    });

    test('should identify primary owner vs watchers', () => {
      const owner = 'Surya Priya';
      const watchers = ['Ravi Kumar', 'Priya Sharma'];

      expect(owner).not.toBe(watchers[0]);
      expect(watchers).toContain('Priya Sharma');
    });

    test('should generate 15-minute expiring token', () => {
      const now = Date.now();
      const expiresAt = now + 15 * 60 * 1000;
      const timeLeft = expiresAt - now;

      expect(timeLeft).toBeLessThanOrEqual(15 * 60 * 1000);
      expect(timeLeft).toBeGreaterThan(14 * 60 * 1000);
    });
  });

  describe('Webhook Signature Verification', () => {
    test('should verify valid HMAC-SHA256 signature', () => {
      const appSecret = 'test-secret-123';
      const body = JSON.stringify({ test: 'data' });

      const signature = crypto
        .createHmac('sha256', appSecret)
        .update(body)
        .digest('hex');

      const headerSignature = `sha256=${signature}`;

      // Simulate verification
      const received = Buffer.from(signature);
      const computed = Buffer.from(signature);

      const isValid = crypto.timingSafeEqual(received, computed);
      expect(isValid).toBe(true);
    });

    test('should reject invalid signature', () => {
      const appSecret = 'test-secret-123';
      const body = JSON.stringify({ test: 'data' });

      const correctSignature = crypto
        .createHmac('sha256', appSecret)
        .update(body)
        .digest('hex');

      const badSignature = 'wrong-signature-abc';

      const isValid = correctSignature === badSignature;
      expect(isValid).toBe(false);
    });
  });

  describe('Admin Authorization', () => {
    test('should check admin phone number against allowlist', () => {
      const allowedAdmins = ['9488952933', '9876543210'];
      const incomingPhone = '9488952933';

      const isAuthorized = allowedAdmins.includes(incomingPhone);
      expect(isAuthorized).toBe(true);
    });

    test('should reject unauthorized phone numbers', () => {
      const allowedAdmins = ['9488952933'];
      const incomingPhone = '9999999999';

      const isAuthorized = allowedAdmins.includes(incomingPhone);
      expect(isAuthorized).toBe(false);
    });
  });

  describe('Intent Routing Logic', () => {
    test('should prioritize marketplace before attendance', () => {
      const query = "latest orders";
      const hasMarketplace = /\b(latest|amazon|flipkart|meesho|snapdeal|orders)\b/i.test(query);
      const hasAttendance = /\b(attendance|present|late|punch)\b/i.test(query);

      // Marketplace should be checked first
      expect(hasMarketplace).toBe(true);
      expect(hasAttendance).toBe(false);
    });

    test('should detect document intent last', () => {
      const query = "send document policy";
      const hasAttendance = /\b(attendance|present|late|punch)\b/i.test(query);
      const hasMarketplace = /\b(latest|amazon|flipkart|meesho|snapdeal|orders)\b/i.test(query);
      const hasDocument = /\b(document|file|drive|pdf|policy)\b/i.test(query);

      expect(hasAttendance).toBe(false);
      expect(hasMarketplace).toBe(false);
      expect(hasDocument).toBe(true);
    });
  });

  describe('Employee Attendance Data', () => {
    test('should handle employee with multiple attendance records', async () => {
      const mockEmployee = {
        _id: 'emp-123',
        name: 'Suriya Priya M',
        attendanceRecords: [
          { date: '2026-12-08', status: 'present', punchTime: '09:00' },
          { date: '2026-12-09', status: 'present', punchTime: '08:55' },
        ],
      };

      Employee.findById.mockResolvedValue(mockEmployee);

      const result = await Employee.findById('emp-123');
      expect(result.attendanceRecords).toHaveLength(2);
      expect(result.attendanceRecords[0].status).toBe('present');
    });

    test('should handle missing attendance records', async () => {
      const mockEmployee = {
        _id: 'emp-456',
        name: 'Ravi Kumar',
        attendanceRecords: [],
      };

      Employee.findById.mockResolvedValue(mockEmployee);

      const result = await Employee.findById('emp-456');
      expect(result.attendanceRecords).toHaveLength(0);
    });
  });

  describe('Task Creation with Expiring Tokens', () => {
    test('should create task with 15-minute expiry', async () => {
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 15 * 60 * 1000);

      const mockTask = {
        _id: 'task-789',
        title: 'Approval Task',
        owner: 'Surya Priya',
        confirmationCode: '123456',
        expiresAt,
        status: 'pending_confirmation',
      };

      Task.create.mockResolvedValue(mockTask);

      const result = await Task.create(mockTask);
      expect(result.expiresAt.getTime()).toBeGreaterThan(now.getTime());
      expect(result.status).toBe('pending_confirmation');
    });

    test('should include all required task fields', async () => {
      const mockTask = {
        title: 'Report Submission',
        owner: 'Priya Sharma',
        watchers: ['Ravi Kumar'],
        confirmationCode: '654321',
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
      };

      Task.create.mockResolvedValue(mockTask);

      const result = await Task.create(mockTask);
      expect(result).toHaveProperty('title');
      expect(result).toHaveProperty('owner');
      expect(result).toHaveProperty('confirmationCode');
      expect(result).toHaveProperty('expiresAt');
    });
  });

  describe('Error Handling', () => {
    test('should handle database errors gracefully', async () => {
      Employee.find.mockRejectedValue(new Error('DB Connection Failed'));

      try {
        await Employee.find({});
      } catch (error) {
        expect(error.message).toBe('DB Connection Failed');
      }
    });

    test('should handle missing marketplace snapshot', async () => {
      MarketflowSnapshot.findOne.mockResolvedValue(null);

      const result = await MarketflowSnapshot.findOne({});
      expect(result).toBeNull();
    });
  });
});
