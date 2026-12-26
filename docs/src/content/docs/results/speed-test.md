---
title: Speed test
description: What the speed test measures, how the numbers are worked out, and what the bufferbloat grade means.
---

The [speed test](/tools/speed-test/) moves data between your browser and the nearest Cloudflare data centre. It starts when you press the button.

| Mode  | Data used, at most     | Time for each direction, at most |
| ----- | ---------------------- | -------------------------------- |
| Quick | 15 MB down, 10 MB up   | 4 seconds                        |
| Full  | 250 MB down, 125 MB up | 8 seconds                        |

## The numbers

- **Download and upload.** The speed is sampled every quarter of a second, and the result is the 90th percentile of those samples. The slow start of a connection therefore does not pull it down. When all the data arrives in under a second, the result is shown as "at least".
- **Latency.** The median round trip, without the time Cloudflare needs to answer.
- **Jitter.** The average change from one round trip to the next. High jitter makes calls choppy.
- **Latency under load.** The round trip while the line is full. This is what makes a call stutter when someone else starts a download.

## The bufferbloat grade

The grade is the delay a full line adds, on the scale that Waveform's bufferbloat test uses.

| Grade | Added delay      |
| ----- | ---------------- |
| A+    | Under 5 ms       |
| A     | Under 30 ms      |
| B     | Under 60 ms      |
| C     | Under 200 ms     |
| D     | Under 400 ms     |
| F     | 400 ms and above |

## Why another test says something else

A speed test measures the path to one server. Another test uses another server, more connections at once or another way to average. Wi-Fi, a VPN, other devices and a tab in the background all lower the number. For your line itself, use a cable and close everything else.

Your last 20 results are kept in your browser, without your address.
