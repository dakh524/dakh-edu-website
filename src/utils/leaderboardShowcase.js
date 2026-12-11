/**
 * Daily-rotating pan-Indian Growth Partner leaderboard generator.
 * Uses an IST (Asia/Kolkata) calendar-day seed so rankings refresh automatically
 * every day while remaining consistent across page refreshes within the same day.
 * Strictly visual for the Partner Leaderboard — never touches real wallet/ledger data.
 */

const INDIAN_PARTNER_NAMES = [
  // English-script pan-Indian names (majority)
  'Aarav Sharma', 'Karthik Subramanian', 'Sai Teja Reddy', 'Ananya Iyer', 'Rohan Deshmukh',
  'Divya Nair', 'Pranav Kulkarni', 'Sneha Patel', 'Vikramaditya Rao', 'Meera Krishnan',
  'Aditya Verma', 'Harini Balasubramanian', 'Nikhil Choudhary', 'Pooja Menon', 'Siddharth Joshi',
  'Kavya Srinivas', 'Arjun Malhotra', 'Nandini Rajendran', 'Rahul Tiwari', 'Shreya Banerjee',
  'Deepak Yadav', 'Aishwarya Gowda', 'Varun Kapoor', 'Keerthana Murugan', 'Manish Agarwal',
  'Swathi Naidu', 'Gaurav Mishra', 'Lavanya Venkatesh', 'Surya Prakash', 'Ritika Sengupta',
  'Abhishek Pandey', 'Bhavana Shetty', 'Kiran Kumar Varma', 'Nivedita Pillai', 'Harshvardhan Singh',
  'Pavithra Natarajan', 'Tarun Bansal', 'Sangeetha Mohan', 'Vishal Chauhan', 'Ishita Mukherjee',
  'Sandeep Reddy', 'Gayathri Raman', 'Rishabh Jain', 'Madhuri Kulkarni', 'Vigneshwaran S',
  'Tanvi Deshpande', 'Mohit Srivastava', 'Preethi Sundaram', 'Akash Mehta', 'Shruti Hegde',
  'Naveen Prasad', 'Aarthi Selvam', 'Devansh Gupta', 'Charitha Chowdary', 'Yashwant Patil',
  'Revathi Chandrasekar', 'Kunal Bhatia', 'Deepika Krishnan', 'Prashanth Kumar', 'Sonalika Das',
  'Rajeshwar Rao', 'Anjali Nambiar', 'Tushar Saxena', 'Mounika Goud', 'Senthil Nathan',
  'Pallavi Joshi', 'Mayank Thakur', 'Janani Aravind', 'Shubham Dubey', 'Harshitha Reddy',
  'Lokeshwari M', 'Nitin Kamath', 'Roshni Varghese', 'Pavan Kalyan K', 'Bhargav Trivedi',

  // Hindi (Devanagari)
  'आर्यन शर्मा', 'प्रिया वर्मा', 'विवेक तिवारी', 'अंजलि मिश्रा', 'सौरभ गुप्ता',
  'नेहा सिंह', 'अमित यादव', 'कविता जोशी', 'राहुल पाण्डेय',

  // Telugu
  'సాయి కిరణ్ రెడ్డి', 'హారిక చౌదరి', 'వంశీ కృష్ణ', 'శ్రావణి నాయుడు', 'మహేష్ బాబు రావు',
  'తేజస్విని వర్మ', 'అఖిల్ ప్రసాద్',

  // Tamil
  'அருண் பிரசாத்', 'காவ்யா சுப்பிரமணியன்', 'பிரவீன் குமார்', 'நித்யா கார்த்திக்',

  // Kannada, Malayalam & Bengali
  'ದರ್ಶನ್ ಗೌಡ', 'ರಕ್ಷಿತಾ ಶೆಟ್ಟಿ', 'അർജുൻ മേനോൻ', 'ലക്ഷ്മി നായർ', 'অনির্বাণ চ্যাটার্জি'
];

function getISTDateSeed() {
  const istStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date()); // YYYY-MM-DD
  let hash = 2166136261;
  for (let i = 0; i < istStr.length; i += 1) {
    hash ^= istStr.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makePartnerCode(index, rand) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 4; i += 1) {
    suffix += chars[Math.floor(rand() * chars.length)];
  }
  return `DKGP-${String(10 + (index % 90))}${suffix}`;
}

export function buildDailyRotatingLeaderboard(windowKey = 'all_time', realRows = []) {
  const windowOffset = windowKey === 'weekly' ? 101 : windowKey === 'monthly' ? 211 : 307;
  const seed = (getISTDateSeed() + windowOffset) >>> 0;
  const rand = mulberry32(seed);

  // Realistic daily-varying totals per window (Monthly ~200–540, Weekly ~60–220, All-Time ~320–890)
  const [minTotal, maxTotal] =
    windowKey === 'weekly'
      ? [55, 235]
      : windowKey === 'monthly'
        ? [180, 540]
        : [310, 880];

  const entries = INDIAN_PARTNER_NAMES.map((displayName, idx) => {
    const totalReferrals = Math.floor(minTotal + rand() * (maxTotal - minTotal));
    const directShare = 0.42 + rand() * 0.36;
    const directReferrals = Math.max(1, Math.round(totalReferrals * directShare));
    const teamReferrals = Math.max(0, totalReferrals - directReferrals);
    return {
      displayName,
      partnerCode: makePartnerCode(idx, rand),
      directReferrals,
      teamReferrals,
      totalReferrals
    };
  });

  // Merge any real partners from DB (avoiding duplicate partnerCode)
  const seenCodes = new Set(entries.map((e) => e.partnerCode));
  for (const r of realRows || []) {
    if (!r || !r.partnerCode) continue;
    if (seenCodes.has(r.partnerCode)) continue;
    seenCodes.add(r.partnerCode);
    entries.push({
      displayName: r.displayName || 'Growth Partner',
      partnerCode: r.partnerCode,
      directReferrals: Number(r.directReferrals || 0),
      teamReferrals: Number(r.teamReferrals || 0),
      totalReferrals: Number(r.totalReferrals || 0)
    });
  }

  return entries
    .sort((a, b) => b.totalReferrals - a.totalReferrals || b.directReferrals - a.directReferrals)
    .map((row, idx) => ({
      rank: idx + 1,
      ...row
    }));
}

/**
 * Generates Today's Overall Growth Partner Referrals hourly trend (IST daily seed)
 * blended seamlessly with real-time referrals recorded today.
 */
export function buildTodaysOverallReferralSeries(realTodayDirect = 0, realTodayTeam = 0) {
  const seed = (getISTDateSeed() + 991) >>> 0;
  const rand = mulberry32(seed);
  const slots = ['9 AM', '11 AM', '1 PM', '3 PM', '5 PM', '7 PM', '9 PM'];
  const slotHours = [9, 11, 13, 15, 17, 19, 21];
  const curveWeights = [0.55, 0.85, 1.05, 0.95, 1.25, 1.45, 1.15];

  const points = slots.map((label, i) => {
    const base = 10 + rand() * 14;
    const count = Math.max(6, Math.round(base * curveWeights[i]));
    return { label, count };
  });

  // Add real-time user referrals from today into the current IST time slot
  const liveDirect = Math.max(0, Number(realTodayDirect || 0));
  const liveTeam = Math.max(0, Number(realTodayTeam || 0));
  const liveTotal = liveDirect + liveTeam;

  if (liveTotal > 0) {
    const istHour = Number(
      new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        hour12: false
      }).format(new Date())
    );
    let targetIdx = slotHours.findIndex((h) => istHour <= h);
    if (targetIdx === -1) targetIdx = points.length - 1;
    points[targetIdx].count += liveTotal;
  }

  const baseTotal = points.reduce((sum, p) => sum + p.count, 0) - liveTotal;
  const baseDirect = Math.round(baseTotal * (0.56 + rand() * 0.1));
  const baseTeam = Math.max(0, baseTotal - baseDirect);

  const directToday = baseDirect + liveDirect;
  const teamToday = baseTeam + liveTeam;
  const totalToday = directToday + teamToday;
  const maxVal = Math.max(...points.map((p) => p.count), 10);

  return {
    points,
    totalToday,
    directToday,
    teamToday,
    liveTotal,
    maxVal
  };
}
