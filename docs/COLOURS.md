# SafeMate — Complete UI Colour & Design System

I want you to implement a consistent, premium-quality colour system throughout my existing women safety application called **SafeMate**.

## 1. Brand Identity

**App Name:** SafeMate

**Tagline:** Safety Anytime. Freedom Everywhere.

**Design Philosophy:**
- Premium and modern
- Minimalist and clean
- Trustworthy and secure
- Empowering, not childish
- Soft and calming for everyday use
- Highly visible emergency interactions
- Consistent across every screen and component

The app should look like a professional safety and security platform, not a typical pink-themed women's application.

## 2. Primary Colour Palette

Use these exact HEX codes throughout the application.

| Colour Name | HEX Code | Purpose |
|---|---|---|
| Primary Purple | #6C3CE9 | Main brand colour, primary buttons, active navigation |
| Secondary Lavender | #B99AFF | Secondary buttons, icons, highlights |
| Light Lavender | #EDE5FF | Selected states, soft backgrounds |
| Background | #F8F6FF | Main application background |
| Surface White | #FFFFFF | Cards, modals, input fields |
| Primary Text | #211A32 | Headings and important text |
| Secondary Text | #716A80 | Descriptions and supporting text |
| Muted Text | #A49CAF | Placeholders and disabled text |
| Border | #E8E2F0 | Card borders and dividers |
| Emergency Red | #DC3545 | SOS, danger alerts, emergency actions |
| Success Green | #159B65 | Safe status and successful actions |
| Warning Amber | #F2A900 | Warnings and caution notifications |
| Info Blue | #3182CE | Informational messages |

## 3. Button Colours

**Primary Button**
- Background: #6C3CE9
- Text: #FFFFFF
- Hover: #5829D5
- Active: #4820B8
- Border Radius: 12px

**Secondary Button**
- Background: #EDE5FF
- Text: #6C3CE9
- Hover: #DFD2FF

**Outline Button**
- Background: Transparent
- Border: #6C3CE9
- Text: #6C3CE9
- Hover Background: #F1EBFF

**Emergency SOS Button**
- Background: #DC3545
- Text: #FFFFFF
- Hover: #C82333
- Active: #A71D2A

Emergency red must be reserved for SOS and critical emergency-related interactions.

## 4. Background & Card Colours

- Main background: #F8F6FF
- Dashboard background: #F8F6FF
- Card background: #FFFFFF
- Secondary card background: #F3EEFF
- Input background: #FFFFFF
- Modal background: #FFFFFF
- Sidebar background: #FFFFFF
- Bottom navigation background: #FFFFFF

Use subtle shadows and thin lavender-grey borders. Avoid excessive shadows and strong gradients.

## 5. Typography Colours

- Main headings: #211A32
- Body text: #393246
- Secondary descriptions: #716A80
- Placeholder text: #A49CAF
- Links: #6C3CE9
- Links hover: #5829D5
- Text on primary buttons: #FFFFFF
- Text on SOS buttons: #FFFFFF

Maintain strong readability and sufficient colour contrast.

## 6. Navigation System

**Bottom Navigation / Sidebar**
- Background: #FFFFFF
- Active icon: #6C3CE9
- Active text: #6C3CE9
- Inactive icon: #A49CAF
- Inactive text: #716A80
- Active background: #F1EBFF
- Divider: #E8E2F0

## 7. Status & Notification Colours

**Safe Status**
- Background: #E7F7EF
- Text: #137A4E
- Icon: #159B65

**Danger Status**
- Background: #FDEBED
- Text: #B42332
- Icon: #DC3545

**Warning Status**
- Background: #FFF5DB
- Text: #956000
- Icon: #F2A900

**Information Status**
- Background: #EAF3FF
- Text: #245D9C
- Icon: #3182CE

## 8. Gradients

Use gradients sparingly.

**Primary Brand Gradient:**
linear-gradient(135deg, #6C3CE9 0%, #8D63F4 100%)

**Soft Lavender Gradient:**
linear-gradient(135deg, #F8F6FF 0%, #EDE5FF 100%)

**Emergency Gradient:**
linear-gradient(135deg, #DC3545 0%, #A71D2A 100%)

Use these mainly for hero sections, onboarding screens, and selected promotional elements. Do not apply gradients to every card or component.

## 9. Component-Specific Design

Apply the colour system consistently to:

- Dashboard
- Emergency SOS
- Safe Route
- Live Location Sharing
- Trusted Contacts
- Nearby Safety Network
- Safer Ride
- Safety Score
- User Profile
- Settings
- Authentication and Registration
- Notifications
- Chat and Support
- Forms and Input Fields
- Maps and Location Markers

Important:
- SOS must always be visually distinguishable from normal actions.
- Safe route indicators should use appropriate green and caution colours.
- Selected navigation items must use the primary purple.
- Cards should remain clean and mostly white.
- Avoid using purple for every single element. Maintain a visual hierarchy.

## 10. CSS Variables

Create a central colour system using CSS variables:

:root {
  --color-primary: #6C3CE9;
  --color-primary-hover: #5829D5;
  --color-secondary: #B99AFF;
  --color-lavender-light: #EDE5FF;

  --color-background: #F8F6FF;
  --color-surface: #FFFFFF;
  --color-surface-secondary: #F3EEFF;

  --color-text-primary: #211A32;
  --color-text-secondary: #716A80;
  --color-text-muted: #A49CAF;

  --color-border: #E8E2F0;

  --color-danger: #DC3545;
  --color-danger-hover: #C82333;
  --color-success: #159B65;
  --color-warning: #F2A900;
  --color-info: #3182CE;
}

## 11. Implementation Instructions

1. First inspect my existing project structure and identify the current styling system.
2. Apply this colour palette consistently across the existing application.
3. Create reusable theme variables instead of hardcoding colours in individual components.
4. Preserve all existing functionality, routes, APIs, authentication, and application logic.
5. Do not unnecessarily redesign or remove existing features.
6. Ensure responsive behaviour on desktop, tablet, and mobile.
7. Maintain accessibility and readable colour contrast.
8. Make the design consistent across all pages, not just the dashboard.
9. If dark mode already exists, create a coordinated dark theme without changing the default light theme.
10. At the end, report which files and components were updated.

**Final Goal:**

I want SafeMate to have a distinctive Deep Purple + Lavender + White identity, with Emergency Red reserved for critical safety actions.

The final interface should feel like a premium, production-ready women's safety application with a professional visual identity.