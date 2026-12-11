const Deposit = require("../models/DepositModel");
const Withdrawal = require("../models/WithdrawalModel");

/* =====================================================
   MONEY HELPERS
   Convert Decimal128 values to integer cents.
===================================================== */

const toCents = (value) => {
  const raw = value?.toString?.() ?? String(value ?? "0");

  const negative = raw.startsWith("-");
  const normalized = negative ? raw.slice(1) : raw;

  const [wholePart = "0", fractionPart = ""] = normalized.split(".");

  const whole = BigInt(wholePart || "0");
  const fraction = BigInt((fractionPart + "00").slice(0, 2));

  const cents = whole * 100n + fraction;

  return negative ? -cents : cents;
};

const formatCents = (cents) => {
  const negative = cents < 0n;
  const absolute = negative ? -cents : cents;

  const whole = absolute / 100n;
  const fraction = String(absolute % 100n).padStart(2, "0");

  return `${negative ? "-" : ""}${whole}.${fraction}`;
};

/* =====================================================
   DAILY AGGREGATION
===================================================== */

const aggregateDailyRecords = async ({
  Model,
  dateField,
  startDate,
  endDate,
  successfulOnly = false,
}) => {
  const match = {
    [dateField]: {
      $gte: startDate,
      $lt: endDate,
    },
  };

  if (successfulOnly) {
    match.status = "successful";
  }

  return Model.aggregate([
    {
      $match: match,
    },
    {
      $group: {
        _id: {
          $dateToString: {
            format: "%Y-%m-%d",
            date: `$${dateField}`,
            timezone: "UTC",
          },
        },
        count: {
          $sum: 1,
        },
        amount: {
          $sum: "$amount",
        },
      },
    },
    {
      $sort: {
        _id: 1,
      },
    },
  ]);
};

/* =====================================================
   BUILD COMPLETE DAILY SERIES
   Include dates with zero transactions.
===================================================== */

const buildDailySeries = ({
  startDate,
  endDate,
  depositRequests,
  successfulDeposits,
  withdrawalRequests,
  successfulWithdrawals,
}) => {
  const createLookup = (records) => {
    return new Map(
      records.map((record) => [
        record._id,
        {
          count: record.count,
          amount: toCents(record.amount),
        },
      ]),
    );
  };

  const depositRequestMap = createLookup(depositRequests);
  const successfulDepositMap = createLookup(successfulDeposits);
  const withdrawalRequestMap = createLookup(withdrawalRequests);
  const successfulWithdrawalMap = createLookup(successfulWithdrawals);

  const daily = [];

  const cursor = new Date(startDate);

  while (cursor < endDate) {
    const date = cursor.toISOString().slice(0, 10);

    const depositRequest = depositRequestMap.get(date);
    const successfulDeposit = successfulDepositMap.get(date);
    const withdrawalRequest = withdrawalRequestMap.get(date);
    const successfulWithdrawal = successfulWithdrawalMap.get(date);

    daily.push({
      date,

      depositRequestsCount: depositRequest?.count || 0,
      depositRequestedAmount: formatCents(
        depositRequest?.amount || 0n,
      ),

      successfulDepositsCount: successfulDeposit?.count || 0,
      successfulDepositsAmount: formatCents(
        successfulDeposit?.amount || 0n,
      ),

      withdrawalRequestsCount: withdrawalRequest?.count || 0,
      withdrawalRequestedAmount: formatCents(
        withdrawalRequest?.amount || 0n,
      ),

      successfulWithdrawalsCount: successfulWithdrawal?.count || 0,
      successfulWithdrawalsAmount: formatCents(
        successfulWithdrawal?.amount || 0n,
      ),
    });

    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  return daily;
};

/* =====================================================
   CALCULATE PERIOD TOTALS
===================================================== */

const calculateTotals = (daily) => {
  const totals = {
    depositRequestsCount: 0,
    depositRequestedAmount: 0n,

    successfulDepositsCount: 0,
    successfulDepositsAmount: 0n,

    withdrawalRequestsCount: 0,
    withdrawalRequestedAmount: 0n,

    successfulWithdrawalsCount: 0,
    successfulWithdrawalsAmount: 0n,
  };

  for (const day of daily) {
    totals.depositRequestsCount += day.depositRequestsCount;
    totals.depositRequestedAmount += toCents(
      day.depositRequestedAmount,
    );

    totals.successfulDepositsCount += day.successfulDepositsCount;
    totals.successfulDepositsAmount += toCents(
      day.successfulDepositsAmount,
    );

    totals.withdrawalRequestsCount += day.withdrawalRequestsCount;
    totals.withdrawalRequestedAmount += toCents(
      day.withdrawalRequestedAmount,
    );

    totals.successfulWithdrawalsCount +=
      day.successfulWithdrawalsCount;

    totals.successfulWithdrawalsAmount += toCents(
      day.successfulWithdrawalsAmount,
    );
  }

  return {
    depositRequestsCount: totals.depositRequestsCount,
    depositRequestedAmount: formatCents(
      totals.depositRequestedAmount,
    ),

    successfulDepositsCount: totals.successfulDepositsCount,
    successfulDepositsAmount: formatCents(
      totals.successfulDepositsAmount,
    ),

    withdrawalRequestsCount: totals.withdrawalRequestsCount,
    withdrawalRequestedAmount: formatCents(
      totals.withdrawalRequestedAmount,
    ),

    successfulWithdrawalsCount: totals.successfulWithdrawalsCount,
    successfulWithdrawalsAmount: formatCents(
      totals.successfulWithdrawalsAmount,
    ),
  };
};

/* =====================================================
   GET FINANCIAL ANALYTICS
   GET /api/v1/admin/analytics/financial
===================================================== */

exports.getFinancialAnalytics = async (req, res) => {
  try {
    const allowedRanges = {
      "7d": 7,
      "30d": 30,
      "90d": 90,
    };

    const range = req.query.range || "30d";

    if (!Object.prototype.hasOwnProperty.call(allowedRanges, range)) {
      return res.status(400).json({
        status: "error",
        message: "Invalid analytics range. Use 7d, 30d, or 90d.",
      });
    }

    const days = allowedRanges[range];

    // Use UTC calendar boundaries consistently.
    const endDate = new Date();
    endDate.setUTCHours(0, 0, 0, 0);
    endDate.setUTCDate(endDate.getUTCDate() + 1);

    const startDate = new Date(endDate);
    startDate.setUTCDate(startDate.getUTCDate() - days);

    // Run all four aggregations concurrently.
    const [
      depositRequests,
      successfulDeposits,
      withdrawalRequests,
      successfulWithdrawals,
    ] = await Promise.all([
      aggregateDailyRecords({
        Model: Deposit,
        dateField: "createdAt",
        startDate,
        endDate,
      }),

      aggregateDailyRecords({
        Model: Deposit,
        dateField: "creditedAt",
        startDate,
        endDate,
        successfulOnly: true,
      }),

      aggregateDailyRecords({
        Model: Withdrawal,
        dateField: "createdAt",
        startDate,
        endDate,
      }),

      aggregateDailyRecords({
        Model: Withdrawal,
        dateField: "completedAt",
        startDate,
        endDate,
        successfulOnly: true,
      }),
    ]);

    const daily = buildDailySeries({
      startDate,
      endDate,
      depositRequests,
      successfulDeposits,
      withdrawalRequests,
      successfulWithdrawals,
    });

    const totals = calculateTotals(daily);

    return res.status(200).json({
      status: "success",
      message: "Financial analytics retrieved successfully.",

      data: {
        currency: "USD",
        range,
        timezone: "UTC",

        period: {
          from: startDate.toISOString().slice(0, 10),
          to: new Date(endDate.getTime() - 86400000)
            .toISOString()
            .slice(0, 10),
        },

        totals,
        daily,
      },
    });
  } catch (error) {
    console.error("Admin Financial Analytics Error:", error);

    return res.status(500).json({
      status: "error",
      message: "Unable to retrieve financial analytics.",
    });
  }
};
