import { motion } from 'framer-motion';

const PrivacyPolicy = () => {
  return (
    <div className="pt-32 pb-24 px-6 lg:px-8 max-w-4xl mx-auto text-[var(--color-brand-text-primary)]">
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
      >
        <h1 className="text-4xl md:text-5xl font-black mb-6 text-gray-900 tracking-tight">Privacy Policy</h1>
        <div className="text-gray-500 font-medium mb-8">
          <p><strong>DAKH Edu Solutions | Learn. Build. Earn.</strong></p>
          <p>Website: <a href="https://www.dakhedusolutions.in/" className="text-purple-600 hover:underline">https://www.dakhedusolutions.in/</a></p>
          <p><strong>Last Updated:</strong> December 12, 2026</p>
        </div>

        <div className="bg-purple-50 p-6 rounded-xl border border-purple-200 mb-12 shadow-sm">
          <h2 className="text-2xl font-bold text-gray-900 mb-4">Sairam Hub — App-Specific Privacy Notice</h2>
          <ul className="space-y-2 text-gray-800 mb-6 text-lg">
            <li><strong>App Name:</strong> Sairam Hub</li>
            <li><strong>Android Package Name:</strong> com.sairamhub.myapp</li>
            <li><strong>Developer:</strong> DHIVAKAR</li>
            <li><strong>Organization:</strong> DAKH Edu Solutions</li>
            <li><strong>Official Website:</strong> <a href="https://www.dakhedusolutions.in/" className="text-purple-600 hover:underline">https://www.dakhedusolutions.in/</a></li>
          </ul>
          <p className="text-gray-800 font-medium leading-relaxed">
            This Privacy Policy applies to Sairam Hub, an Android application developed and published by DHIVAKAR and associated with DAKH Edu Solutions. The Android package name of the application is com.sairamhub.myapp.
          </p>
        </div>

        <div className="space-y-12">
          <section>
            <h2 className="text-2xl font-bold text-gray-900 mb-4">1. Introduction</h2>
            <p className="text-gray-600 leading-relaxed">
              DAKH Edu Solutions ("we", "us", "our") is a software development agency and student community platform. We build websites, mobile apps, and software solutions for businesses and institutions, while also running a large community of students through skill-building programs, training, and placement support.
            </p>
            <p className="text-gray-600 leading-relaxed mt-4">
              This Privacy Policy covers www.dakhedusolutions.in, our client-facing software/development services, our student community programs, and any mobile/web applications we build and operate — for ourselves or on behalf of our clients (together, the "Services"). By using our Services, you agree to the practices described here. If you do not agree, please do not use the Services.
            </p>
            <p className="text-gray-600 leading-relaxed mt-4 font-semibold">
              As explicitly stated above, this Privacy Policy also specifically covers the Sairam Hub application (com.sairamhub.myapp) and the DAKH Intern application (in.dakhedusolutions.intern), both developed and published by DHIVAKAR in association with DAKH Edu Solutions.
            </p>
          </section>

          <section>
            <h2 className="text-2xl font-bold text-gray-900 mb-4">2. Sairam Hub — Information We Collect</h2>
            <p className="text-gray-600 leading-relaxed">
              Sairam Hub does not intentionally collect personal information unless a particular feature requires it. The current application does not require user accounts or registration. Therefore, it does not collect names, phone numbers, passwords, payment information, location, contacts, camera data, microphone data, photos, advertising IDs, or analytics data. It primarily serves as a portal to access external educational resources.
            </p>
          </section>

          <section>
            <h2 className="text-2xl font-bold text-gray-900 mb-4">3. How Sairam Hub Uses Information</h2>
            <p className="text-gray-600 leading-relaxed mb-4">Any information processed by the Sairam Hub app is used solely for legitimate app functionality such as:</p>
            <ul className="list-disc pl-6 space-y-2 text-gray-600">
              <li>Providing educational resources</li>
              <li>Displaying academic content</li>
              <li>Displaying announcements</li>
              <li>Opening external educational resources</li>
              <li>Maintaining app functionality</li>
              <li>Diagnosing crashes or technical problems</li>
            </ul>
          </section>

          <section>
            <h2 className="text-2xl font-bold text-gray-900 mb-4">4. Third-Party Services and External Links</h2>
            <p className="text-gray-600 leading-relaxed">
              Sairam Hub may provide access to external services such as Google Drive and Google Sheets to open educational links. These external services have their own privacy policies and terms of service. Sairam Hub does not control the privacy practices of those external services.
            </p>
          </section>

          <section>
            <h2 className="text-2xl font-bold text-gray-900 mb-4">5. Sairam Hub Data Sharing</h2>
            <p className="text-gray-600 leading-relaxed">
              Sairam Hub does not collect personal information and therefore does not share or sell any personal information with third parties. We do not share information with placement companies, payment processors, or advertisers through this application.
            </p>
          </section>

          <section>
            <h2 className="text-2xl font-bold text-gray-900 mb-4">6. Sairam Hub — App Permissions</h2>
            <p className="text-gray-600 leading-relaxed">
              The Sairam Hub application requests only the permissions necessary for its functionality, specifically basic Internet access to load external educational links and resources. The application does not request sensitive permissions such as location, contacts, camera, or microphone access.
            </p>
          </section>

          <div className="my-10 border-t border-gray-200"></div>

          <section id="dakh-intern-privacy">
            <h2 className="text-2xl font-bold text-gray-900 mb-4">7. DAKH Intern — App-Specific Privacy Notice</h2>
            <div className="bg-purple-50 p-6 rounded-xl border border-purple-200 mb-6 shadow-sm">
              <ul className="space-y-2 text-gray-800 text-base sm:text-lg mb-4">
                <li><strong>App Name:</strong> DAKH Intern</li>
                <li><strong>Android Package ID:</strong> in.dakhedusolutions.intern</li>
                <li><strong>Developer:</strong> DHIVAKAR</li>
                <li><strong>Organization:</strong> DAKH Edu Solutions</li>
                <li><strong>Official Website:</strong> <a href="https://www.dakhedusolutions.in/" className="text-purple-600 hover:underline">https://www.dakhedusolutions.in/</a></li>
              </ul>
              <p className="text-gray-800 font-medium leading-relaxed">
                This notice applies specifically to the <strong>DAKH Intern</strong> mobile application (<code>in.dakhedusolutions.intern</code>), developed and published by DHIVAKAR for DAKH Edu Solutions, which provides registered interns with authenticated access to their internship dashboard, learning modules, capstone projects, study guides, and certificate verification.
              </p>
            </div>

            <div className="space-y-6 text-gray-600 leading-relaxed">
              <div>
                <h3 className="text-xl font-semibold text-gray-800 mb-2">7.1 Information Collected &amp; Displayed</h3>
                <p className="mb-2">
                  DAKH Intern only accesses and displays data necessary to deliver the enrolled internship program:
                </p>
                <ul className="list-disc pl-6 space-y-1.5">
                  <li><strong>Account &amp; Profile Details:</strong> Full name, registered email address, phone number, college/institution, department, year of study, Intern ID (e.g., <code>DES/INT/...</code> or <code>DAKH/INTERN/...</code>), internship domain, plan/mode, start date, and end date (collected during official DAKH internship registration).</li>
                  <li><strong>Capstone Project Choice:</strong> Your selected capstone project title saved to your intern profile in Supabase (<code>students.selected_project</code>).</li>
                  <li><strong>No Sensitive Device Data:</strong> DAKH Intern does not collect precise GPS location, contacts, SMS, call logs, camera/microphone recordings, or third-party advertising IDs.</li>
                </ul>
              </div>

              <div>
                <h3 className="text-xl font-semibold text-gray-800 mb-2">7.2 Authentication &amp; Access Controls</h3>
                <p>
                  Interns sign in using their assigned Intern ID or registered email address and password. Authentication is verified server-side via DAKH Edu Solutions&apos; backend API hosted on <strong>Vercel</strong> (<code>/api/submit-payment-utr</code>) and issues a secure <strong>Supabase Authentication</strong> JWT session. Passwords are managed through Supabase Auth and are not stored in plaintext in client storage. Access is automatically restricted for suspended accounts and expires automatically after the internship end date.
                </p>
              </div>

              <div>
                <h3 className="text-xl font-semibold text-gray-800 mb-2">7.3 Learning Progress &amp; Local Storage</h3>
                <p>
                  Weekly curriculum modules, tasks, and quizzes are fetched from Supabase (<code>lms_modules</code>) and built-in domain curricula. Module completion status (<code>progress_&lt;studentId&gt;</code>) and session UI notices are stored locally on your device using browser/WebView local storage. Clearing app storage or uninstalling the app removes locally cached progress.
                </p>
              </div>

              <div>
                <h3 className="text-xl font-semibold text-gray-800 mb-2">7.4 Project &amp; Report Submissions</h3>
                <p>
                  Final internship projects and consolidated task reports are submitted through the official <strong>Google Forms</strong> submission link provided inside the dashboard (along with any Google Drive viewer links the intern chooses to submit). Submission responses are collected and processed by Google Forms under Google&apos;s Privacy Policy rather than stored inside the app&apos;s local storage.
                </p>
              </div>

              <div>
                <h3 className="text-xl font-semibold text-gray-800 mb-2">7.5 Offer Letters &amp; Certificate Records</h3>
                <p>
                  Authenticated interns can access their official Offer Letter PDFs through our secured backend endpoint (<code>/api/download-offer-letter</code>), which verifies authenticated ownership before serving the document. Official Completion Certificates (<em>Internship Completion – Project Verified</em>) and Training Participation Certificates (<em>Internship Participation – Training Verified</em>) are verified through <code>/api/verify-certificate</code> using signed QR tokens or Intern/Certificate IDs.
                </p>
              </div>

              <div>
                <h3 className="text-xl font-semibold text-gray-800 mb-2">7.6 Infrastructure &amp; Third-Party Integrations</h3>
                <ul className="list-disc pl-6 space-y-1.5">
                  <li><strong>Supabase:</strong> Authentication (JWT), PostgreSQL database (<code>students</code>, <code>registrations</code>, <code>lms_modules</code>), and Row Level Security (RLS) policies.</li>
                  <li><strong>Vercel:</strong> Serverless API hosting for authentication, offer letter download, and certificate verification endpoints on <code>www.dakhedusolutions.in</code>.</li>
                  <li><strong>YouTube:</strong> Embedded instructional video lessons streamed directly from YouTube inside learning modules.</li>
                  <li><strong>Google Forms &amp; Google Drive:</strong> Final project/report submission forms and downloadable study guides.</li>
                  <li><strong>External Learning &amp; Support Links:</strong> Links to official developer documentation and direct phone/email/WhatsApp support channels.</li>
                </ul>
                <p className="mt-2">
                  DAKH Intern does not sell personal information and does not share intern data with third-party advertising networks.
                </p>
              </div>

              <div>
                <h3 className="text-xl font-semibold text-gray-800 mb-2">7.7 Local Notifications</h3>
                <p>
                  Where reminder notifications (such as module unlock, task, or internship schedule reminders) are enabled in the Android app, they operate as <strong>local on-device notifications</strong>. On Android 13 and above, notification permission is optional and requested only with user consent; notification schedules remain on-device and are not shared with third-party ad networks.
                </p>
              </div>

              <div>
                <h3 className="text-xl font-semibold text-gray-800 mb-2">7.8 Data Security</h3>
                <p>
                  All network traffic between DAKH Intern, Vercel APIs, and Supabase is encrypted in transit over HTTPS/TLS. Database access is governed by Supabase Row Level Security (RLS) so authenticated interns can access only their own records. Administrative service-role credentials are strictly server-side and are never embedded in the app.
                </p>
              </div>

              <div>
                <h3 className="text-xl font-semibold text-gray-800 mb-2">7.9 Data Retention &amp; Account Deletion</h3>
                <p className="mb-2">
                  Active intern login accounts are retained for the duration of the internship. After internship completion and official certificate issuance, DAKH Edu Solutions safely removes eligible Supabase Authentication login accounts (provided the user holds no other active internship or platform role) while retaining non-authentication internship, payment, and certificate verification records so employers and academic institutions can continue verifying issued credentials.
                </p>
                <p>
                  To request account deletion, access, or correction of your DAKH Intern data at any time, email{' '}
                  <a href="mailto:info@dakhedusolutions.in" className="text-purple-600 hover:underline font-medium">info@dakhedusolutions.in</a>{' '}
                  or contact <strong>+91 877 831 7180</strong> with your registered email address and Intern ID. Verified requests are processed promptly, subject to retention of mandatory financial and issued certificate verification records.
                </p>
              </div>

              <div>
                <h3 className="text-xl font-semibold text-gray-800 mb-2">7.10 DAKH Intern Privacy Contact</h3>
                <div className="bg-gray-50 rounded-xl p-4 border border-gray-200 text-sm space-y-1">
                  <p><strong>Developer:</strong> DHIVAKAR (DAKH Edu Solutions)</p>
                  <p><strong>Email:</strong> <a href="mailto:info@dakhedusolutions.in" className="text-purple-600 hover:underline">info@dakhedusolutions.in</a> / <a href="mailto:dakhedusolution@gmail.com" className="text-purple-600 hover:underline">dakhedusolution@gmail.com</a></p>
                  <p><strong>Phone / WhatsApp:</strong> <a href="tel:+918778317180" className="text-purple-600 hover:underline">+91 877 831 7180</a></p>
                  <p><strong>Location:</strong> Chennai, Tamil Nadu, India</p>
                </div>
              </div>
            </div>
          </section>

          <div className="my-10 border-t border-gray-200"></div>

          <section>
            <h2 className="text-2xl font-bold text-gray-900 mb-4">8. Who This Policy Covers (General Services)</h2>
            <p className="text-gray-600 leading-relaxed mb-4">This policy applies to:</p>
            <ul className="list-disc pl-6 space-y-2 text-gray-600">
              <li>Visitors and users of www.dakhedusolutions.in</li>
              <li>Members of our student community (learners, trainees, job-seekers)</li>
              <li>Clients and businesses who engage us for software, app, or website development</li>
              <li>End users of apps/platforms we develop and operate for our clients</li>
            </ul>
          </section>

          <section>
            <h2 className="text-2xl font-bold text-gray-900 mb-4">9. Information We Collect (General Services)</h2>
            
            <h3 className="text-xl font-semibold text-gray-800 mb-3 mt-6">9.1 Information You Provide</h3>
            <ul className="list-disc pl-6 space-y-2 text-gray-600">
              <li>Name, email address, phone number</li>
              <li>Educational/professional details (qualification, institution, resume/CV, skills) for community, training, and placement services</li>
              <li>Business details (company name, project requirements, contact person) for clients engaging our development services</li>
              <li>Account credentials (username, password)</li>
              <li>Payment and billing details for paid programs or services</li>
              <li>Project files, content, or data shared with us for development work</li>
              <li>Messages, feedback, or support queries</li>
            </ul>

            <h3 className="text-xl font-semibold text-gray-800 mb-3 mt-6">9.2 Information Collected Automatically</h3>
            <ul className="list-disc pl-6 space-y-2 text-gray-600">
              <li>Device information (device model, OS, browser type, unique identifiers)</li>
              <li>Log data (IP address, access times, pages/screens visited, app crashes)</li>
              <li>Usage data (course/community engagement, features used, session duration)</li>
            </ul>

            <h3 className="text-xl font-semibold text-gray-800 mb-3 mt-6">9.3 Client Project Data</h3>
            <p className="text-gray-600 leading-relaxed">
              When we develop or manage software, apps, or websites for a client, we may process end-user data strictly as instructed by that client (e.g., their students, customers, or employees). In such cases, the client remains the data controller, and we act as a processor/developer under their direction.
            </p>
          </section>

          <section>
            <h2 className="text-2xl font-bold text-gray-900 mb-4">10. How We Use Information (General Services)</h2>
            <ul className="list-disc pl-6 space-y-2 text-gray-600">
              <li>To build, deliver, and maintain software/apps/websites for our clients</li>
              <li>To run our student community — courses, mentorship, events, and skill-building programs</li>
              <li>To provide placement and internship assistance</li>
              <li>To create and manage user accounts across our platforms</li>
              <li>To process payments for programs or development services</li>
              <li>To communicate updates, support responses, and (with consent) promotional content</li>
              <li>To improve our website, apps, and services</li>
              <li>To comply with legal obligations</li>
            </ul>
          </section>

          <section>
            <h2 className="text-2xl font-bold text-gray-900 mb-4">11. Sharing of Information (General Services)</h2>
            <p className="text-gray-600 leading-relaxed mb-4">We do not sell personal information. We may share it with:</p>
            <ul className="list-disc pl-6 space-y-2 text-gray-600">
              <li>Placement/hiring partners, only with your consent, for job or internship opportunities</li>
              <li>Service providers (hosting, analytics, payment processors) bound by confidentiality obligations</li>
              <li>The client business/institution, where the app or platform you're using was built and is operated by us on their behalf</li>
              <li>Law enforcement or regulators, where required by law</li>
              <li>A successor entity in case of merger, acquisition, or restructuring</li>
            </ul>
          </section>

          <section>
            <h2 className="text-2xl font-bold text-gray-900 mb-4">12. Third-Party Services (General Services)</h2>
            <p className="text-gray-600 leading-relaxed mb-4">Our website, community platform, and client apps may use:</p>
            <ul className="list-disc pl-6 space-y-2 text-gray-600">
              <li><strong>Analytics</strong> (e.g., Google Analytics/Firebase) to understand usage</li>
              <li><strong>Payment gateways</strong> (e.g., Razorpay/Stripe) to process program/service payments</li>
              <li><strong>Cloud hosting</strong> (e.g., AWS/Google Cloud/Firebase) to store data securely</li>
              <li><strong>Communication tools</strong> (e.g., WhatsApp Business API, email services) for support and updates</li>
            </ul>
            <p className="text-gray-600 leading-relaxed mt-4">These providers may collect data under their own privacy policies.</p>
          </section>

          <section>
            <h2 className="text-2xl font-bold text-gray-900 mb-4">13. Children's Privacy</h2>
            <p className="text-gray-600 leading-relaxed">
              Where our community or client apps are used by students under 18, we collect their information only with appropriate consent from a parent, guardian, or the enrolling institution, and only as necessary for educational or community purposes. Parents/guardians may contact us to review, correct, or request deletion of their child's data.
            </p>
          </section>

          <section>
            <h2 className="text-2xl font-bold text-gray-900 mb-4">14. Data Security</h2>
            <p className="text-gray-600 leading-relaxed">
              We use reasonable technical and organizational safeguards (encryption in transit, access controls, restricted internal access) to protect your information, including client project data. No system is 100% secure, so we cannot guarantee absolute protection.
            </p>
          </section>

          <section>
            <h2 className="text-2xl font-bold text-gray-900 mb-4">15. Data Retention</h2>
            <p className="text-gray-600 leading-relaxed">
              We retain personal data only as long as necessary to provide our Services or fulfil a client project, or as required by law, after which it is deleted or anonymized.
            </p>
          </section>

          <section>
            <h2 className="text-2xl font-bold text-gray-900 mb-4">16. Your Rights</h2>
            <p className="text-gray-600 leading-relaxed mb-4">You may:</p>
            <ul className="list-disc pl-6 space-y-2 text-gray-600">
              <li>Access, correct, or update your information</li>
              <li>Request deletion of your data</li>
              <li>Withdraw consent for marketing communications</li>
              <li>Request details on how your data is used</li>
            </ul>
            <p className="text-gray-600 leading-relaxed mt-4">To exercise these rights, contact us using the details in Section 18.</p>
          </section>

          <section>
            <h2 className="text-2xl font-bold text-gray-900 mb-4">17. Cookies (Website)</h2>
            <p className="text-gray-600 leading-relaxed">
              Our website uses cookies to remember preferences, keep you logged in, and understand site traffic. You can disable cookies in your browser settings, though this may affect site functionality.
            </p>
          </section>

          <section>
            <h2 className="text-2xl font-bold text-gray-900 mb-4">18. Contact Us</h2>
            <div className="bg-gray-50 rounded-2xl p-6 border border-gray-100">
              <h3 className="font-bold text-gray-900 mb-2">Sairam Hub Support</h3>
              <p className="text-gray-600 mb-6">Sairam Hub is developed/published by DHIVAKAR and associated with DAKH Edu Solutions.</p>
              
              <h3 className="font-bold text-gray-900 mb-4">DAKH Edu Solutions</h3>
              <ul className="space-y-3 text-gray-600">
                <li><strong>Website:</strong> <a href="https://www.dakhedusolutions.in/" className="text-purple-600 hover:underline">https://www.dakhedusolutions.in/</a></li>
                <li><strong>Email:</strong> <a href="mailto:info@dakhedusolutions.in" className="text-purple-600 hover:underline">info@dakhedusolutions.in</a></li>
                <li><strong>Phone:</strong> <a href="tel:+918778317180" className="text-purple-600 hover:underline">+91 877 831 7180</a></li>
                <li><strong>Address:</strong> Chennai, Tamil Nadu, India</li>
              </ul>
            </div>
          </section>

          <section>
            <h2 className="text-2xl font-bold text-gray-900 mb-4">19. Changes to This Policy</h2>
            <p className="text-gray-600 leading-relaxed">
              We may update this Privacy Policy periodically. Material changes will be posted on our website with an updated "Last Updated" date. Continued use of our Services after changes means you accept the revised policy.
            </p>
          </section>
        </div>
      </motion.div>
    </div>
  );
};

export default PrivacyPolicy;
