export default {
  plugins: {
    tailwindcss: {
      content: [
        '../../apps/frontend/src/components/matrix/{ui,recovery}/**/*.{ts,tsx}',
        '../../libraries/react-shared-libraries/src/form/*.{ts,tsx}',
      ],
    },
  },
};
