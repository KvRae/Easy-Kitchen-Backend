const mongoose = require('mongoose')

const schema = mongoose.Schema;

const userSchema = new mongoose.Schema({
    username: {
        type: String,
        required: true,
        unique: true
    },
    email: {
        type: String,
        required: true,
        unique: true
    },
    password: {
        type: String,
        required: true,
        minlength: 6,
        // Never loaded unless a query asks for it with select('+password')
        select: false,
    },
    // There is no endpoint that changes this; admins are set directly in the database
    role: {
        type: String,
        enum: ['user', 'admin'],
        default: 'user',
    },
    // Increased to invalidate every token issued so far
    tokenVersion: {
        type: Number,
        default: 0,
    },
    phone: {
        type: String,
        required: false,
        sparse: true,
        minlength: 8,
    },
    image:{
        type:String,
        default:'http://localhost:3000/api/users/image/avatar/avatar.jpg'
    },
    recettes: [{ type: schema.Types.ObjectId, ref: "Recette" }],
    comments:[{ type:schema.Types.ObjectId, ref:"Comment"}]

}, {
    timestamps: true,
    toJSON: {
        transform: (doc, ret) => {
            delete ret.password
            delete ret.tokenVersion
            return ret
        }
    }
})

module.exports = mongoose.model('User', userSchema)