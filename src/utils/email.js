const nodemailer = require("nodemailer");

const transporter = nodemailer.createTransport({
  host: process.env.EMAIL_HOST,
  port: Number(process.env.EMAIL_PORT) || 587,
  secure: Number(process.env.EMAIL_PORT) === 465,
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_APP_PASSWORD,
  },
});

/* =========================================
   SEND EMAIL
========================================= */

exports.sendEmail = async (options) => {
  const mailOptions = {
    from: `"Nova Capital" <${process.env.EMAIL_USER}>`,
    to: options.email,
    subject: options.subject,
    text: options.message,
    html: options.html,
  };

  return transporter.sendMail(mailOptions);
};

/* =========================================
   VERIFY EMAIL CONNECTION
========================================= */

exports.verifyEmailConnection = async () => {
  return transporter.verify();
};
