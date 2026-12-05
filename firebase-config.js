// 1) Cole aqui o firebaseConfig do seu projeto (Firebase > Configurações do projeto > Seus apps > Web)
export const firebaseConfig = {
  apiKey: "AIzaSyCT9rs6UwC8PdgLzJqJE9MLH0cTbgjpDzw",
  authDomain: "infinitytranscribe.firebaseapp.com",
  projectId: "infinitytranscribe",
  storageBucket: "infinitytranscribe.firebasestorage.app",
  messagingSenderId: "19885173320",
  appId: "1:19885173320:web:6d27e515bce407064f467d"
};

// 2) Cole aqui a chave do reCAPTCHA Enterprise (necessária para a IA funcionar: veja o passo a passo)
export const recaptchaKey = "6LeHMEAuAAAAAHA30oPd_4qPcr6Mt90CIBLrsFBt";
export const recaptchaTipo = "enterprise";
<head>
  <script src="https://www.google.com/recaptcha/enterprise.js?render=6LeHMEAuAAAAAHA30oPd_4qPcr6Mt90CIBLrsFBt"></script>
  <!-- Your code -->
</head>
